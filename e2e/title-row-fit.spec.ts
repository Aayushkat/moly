import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, test, type ElementHandle, type Locator, type Page } from '@playwright/test'
import { defaultState } from '../src/main/store'
import { addProject } from '../src/main/spaces'
import type { Platform } from '../src/shared/platform'
import { t } from '../src/renderer/src/strings/t'
import { sessionOf, taskOf } from '../tests/fixtures/session'
import { close, launch, openSpace, waitForAgentStart, type Launched } from './launch'

// The renderer draws for Windows on a macOS frame, so there is no Window Controls Overlay and
// main.css reserves its fallback: three 46 px caption buttons.
const CAPTION_FALLBACK_WIDTH = 138
const SESSION = 'Connect Grok, Claude and Codex accounts to one shared space'
const TASK = 'Let every agent account sign in from the Accounts page without a terminal'
const ACCOUNT = 'Default login of the shared build workstation'
const SWEEP_STEP = 8

type Shown = 'full' | 'cut' | 'gone'

interface Box {
  left: number
  right: number
  top: number
  bottom: number
}

interface Row {
  // The texts that give way, first to last: task title, session name, countdown, account name,
  // the word "Context".
  states: Shown[]
  // Every box the row draws side by side; the account name sits inside its pill and is left out.
  boxes: (Box & { name: string })[]
  // The right edge content may reach: on Windows the caption reserve, elsewhere the row's own edge.
  limit: number
}

function buttons(row: Locator, orchestrator: boolean): Locator[] {
  return [
    row.getByRole('button', { name: ACCOUNT }),
    row.getByRole('button', { name: t('header.restart'), exact: true }),
    row.getByRole('button', { name: t('preview.title'), exact: true }),
    row.getByRole('button', {
      name: t(orchestrator ? 'orchestrator.summary.hide' : 'work.panel.tab'),
      exact: true
    }),
    row.getByRole('button', { name: t('header.compact'), exact: true }),
    row.getByRole('button', { name: t('compact.more'), exact: true })
  ]
}

type Handle = ElementHandle<HTMLElement | SVGElement>

async function handle(locator: Locator): Promise<Handle> {
  const found = await locator.elementHandle()
  if (!found) throw new Error('Missing title row element')
  return found
}

interface RowElements {
  texts: Handle[]
  parts: [string, Handle][]
}

async function rowElements(row: Locator, orchestrator: boolean): Promise<RowElements> {
  const texts = await Promise.all(
    [
      row.getByText(TASK, { exact: true }).locator('..'),
      row.getByRole('button', { name: SESSION, exact: true }),
      row.getByTitle(/^Paused/).locator('..'),
      row.getByRole('button', { name: ACCOUNT }).locator('.truncate'),
      row.getByText(t('header.context'), { exact: true })
    ].map(handle)
  )
  const [task, name, countdown, , context] = texts
  const named: [string, Locator][] = [
    ['logo', row.locator('h1 .agent-logo')],
    ['context bar', row.getByTitle(t('board.context', { percent: 40 }))],
    ...buttons(row, orchestrator).map((button, index): [string, Locator] => [
      `button ${index}`,
      button
    ])
  ]
  const others = await Promise.all(
    named.map(async ([label, locator]): Promise<[string, Handle]> => [label, await handle(locator)])
  )
  return {
    texts,
    parts: [
      ['task title', task],
      ['session name', name],
      ['countdown', countdown],
      ['Context', context],
      ...others
    ]
  }
}

// Reads the row; with width set, first lays the row out at that width.
function readRow(
  page: Page,
  elements: RowElements,
  platform: Platform,
  width?: number
): Promise<Row> {
  return page.evaluate(
    ({ texts, parts, windows, caption, width }) => {
      const title = document.querySelector('.working-title')
      const row = title?.firstElementChild
      if (!(title instanceof HTMLElement) || !(row instanceof HTMLElement))
        throw new Error('Missing title row')
      row.style.flex = width === undefined ? '' : `0 0 ${width}px`
      const shown = (element: Element): Shown => {
        if (element.clientWidth === 0) return 'gone'
        if (element.classList.contains('whole-or-hidden')) {
          // Wrapped onto the clipped second line, or on the first line whole, or cut mid-word.
          const range = document.createRange()
          range.selectNodeContents(element)
          const text = range.getBoundingClientRect()
          const box = element.getBoundingClientRect()
          if (text.top >= box.bottom - 0.5) return 'gone'
          return text.right <= box.right + 0.5 ? 'full' : 'cut'
        }
        // A text cut only by its own max-width, as the account name is, still counts as full.
        const cap = parseFloat(getComputedStyle(element).maxWidth)
        const natural = Number.isNaN(cap) ? element.scrollWidth : Math.min(element.scrollWidth, cap)
        return element.clientWidth < Math.floor(natural) ? 'cut' : 'full'
      }
      const rowRight = row.getBoundingClientRect().right
      return {
        states: texts.map(shown),
        boxes: parts
          .map(([name, element]) => {
            const { left, right, top, bottom, width } = element.getBoundingClientRect()
            return { name, left, right, top, bottom, width }
          })
          .filter(({ width }) => width > 0),
        limit: windows && width === undefined ? window.innerWidth - caption : rowRight
      }
    },
    {
      texts: elements.texts,
      parts: elements.parts,
      windows: platform === 'windows',
      caption: CAPTION_FALLBACK_WIDTH,
      width
    }
  )
}

const overlaps = (a: Box, b: Box): boolean =>
  a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom && b.top < a.bottom

function expectSound(label: string, { states, boxes, limit }: Row): void {
  for (const [index, a] of boxes.entries())
    for (const b of boxes.slice(index + 1))
      expect(overlaps(a, b), `${label}: ${a.name} overlaps ${b.name}`).toBe(false)
  for (const box of boxes)
    expect(box.right, `${label}: ${box.name} reaches past the row`).toBeLessThanOrEqual(limit + 0.5)
  expect(states[4], `${label}: "Context" is cut mid-word`).not.toBe('cut')
  for (const [index, state] of states.entries())
    if (state !== 'full')
      expect(states.slice(0, index), `${label}: ${states.join(', ')}`).toEqual(
        states.slice(0, index).map(() => 'gone')
      )
}

// The topmost element at the button's centre is the button or something inside it.
function clickable(button: Locator): Promise<boolean> {
  return button.evaluate((element) => {
    const box = element.getBoundingClientRect()
    const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)
    return hit !== null && element.contains(hit)
  })
}

function launchPaused(platform: Platform, orchestrator: boolean): Promise<Launched> {
  return launch(async (dir) => {
    const configDir = join(dir, 'account')
    await mkdir(configDir, { recursive: true })
    const state = defaultState()
    state.aiAccounts.push({
      id: 'account',
      vendor: 'claude',
      label: ACCOUNT,
      configDir,
      email: null,
      createdAt: '2026-01-01T00:00:00Z'
    })
    state.spaces[0].identity.claudeAccountIds = ['account']
    const project = addProject(state, join(dir, 'notes-app'), state.spaces[0].id)
    state.tasks.push(
      taskOf('task', {
        projectId: project.id,
        title: TASK,
        worktreePath: join(dir, 'notes-app'),
        ...(orchestrator && { orchestratorHome: true as const })
      })
    )
    state.sessions.push(
      sessionOf('task', {
        name: SESSION,
        nameSetByHand: true,
        accountId: 'account',
        // Hours ahead, so the countdown stays up for the whole test.
        pausedUntil: new Date(Date.now() + 5 * 3600_000).toISOString(),
        context: { used: 40, size: 100 },
        // Brings up the skill flow button, or the Tasks toggle in its place in the orchestrator chat, so
        // every button the row can hold is there.
        work: { chain: 'task', items: [], unchecked: [] }
      })
    )
    await mkdir(join(dir, 'user-data'), { recursive: true })
    await writeFile(join(dir, 'user-data', 'state.json'), JSON.stringify(state))
    return { MOLY_RENDERER_PLATFORM: platform }
  })
}

for (const [platform, orchestrator] of [
  ['windows', false],
  ['mac', false],
  ['windows', true]
] as const)
  test(`the ${platform} ${orchestrator ? 'orchestrator' : 'session'} title row gives way in order and never overlaps itself`, async () => {
    const info = test.info()
    const launched = await launchPaused(platform, orchestrator)
    const { app, page } = launched
    try {
      await openSpace(page, 'Default')
      await waitForAgentStart(page, 'task')
      // A settings change the running agent did not start with brings up Restart session.
      await page.evaluate(async () => {
        const { spaces } = await window.moly.getState()
        await window.moly.updateSpaceIdentity(spaces[0].id, {
          ...spaces[0].identity,
          commitName: 'Changed after start'
        })
      })
      const row = page.locator('.title-content')
      await expect(row.getByRole('button', { name: t('header.restart') })).toBeVisible()
      const elements = await rowElements(row, orchestrator)

      for (const width of [960, 1100, 1300, 'maximized'] as const) {
        const label = String(width)
        const expected = await app.evaluate(({ BrowserWindow, screen }, width) => {
          const window = BrowserWindow.getAllWindows()[0]
          const area = screen.getDisplayMatching(window.getBounds()).workArea
          window.setBounds(width === 'maximized' ? area : { width, height: 820 })
          return window.getContentBounds().width
        }, width)
        await expect.poll(() => page.evaluate(() => window.innerWidth)).toBe(expected)
        await page.screenshot({ path: info.outputPath(`title-${label}.png`) })
        expectSound(label, await readRow(page, elements, platform))
        for (const button of buttons(row, orchestrator)) {
          await expect(button).toBeVisible()
          expect(await clickable(button), `${label}: a button is covered`).toBe(true)
        }
      }

      // The window cannot be narrower than 960 px nor wider than the screen, so the row itself is
      // swept from wider than all its texts down to where "Context" drops, through every step.
      const seen = new Set<string>()
      for (let width = 2600; width >= 0; width -= SWEEP_STEP) {
        const read = await readRow(page, elements, platform, width)
        expectSound(`row ${width}`, read)
        read.states.forEach((state, index) => seen.add(`${index} ${state}`))
        if (read.states[4] === 'gone') break
      }
      for (const index of [0, 1, 2, 3])
        for (const state of ['full', 'cut', 'gone'])
          expect(seen, `text ${index} was never ${state}`).toContain(`${index} ${state}`)
      expect(seen).toContain('4 full')
      expect(seen).toContain('4 gone')
    } finally {
      await close(launched)
    }
  })
