import { realpathSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import { defaultState } from '../src/main/store'
import type { FastModeChoice } from '../src/shared/orchestrator/state'
import { t } from '../src/renderer/src/strings/t'
import { close, launch, openOrchestrator, TURN } from './launch'
import { launchOrchestrated, tool } from './skill-flow-fixture'

async function seedProject(dir: string): Promise<void> {
  const state = defaultState()
  state.projects.push({
    id: 'project',
    spaceId: state.spaces[0].id,
    name: 'notes-app',
    slug: 'notes-app',
    repoPath: realpathSync(join(dir, 'notes-app')),
    secrets: [],
    overrides: {}
  })
  await mkdir(join(dir, 'user-data'), { recursive: true })
  await writeFile(join(dir, 'user-data', 'state.json'), JSON.stringify(state))
}

const setFastMode = (page: Page, choice: FastModeChoice): Promise<void> =>
  page.evaluate((choice) => window.moly.setOrchestratorFastMode('project', choice), choice)

const builderId = async (page: Page): Promise<string | null> =>
  (await page.evaluate(() => window.moly.getState())).tasks.find(
    ({ builderSessionId }) => builderSessionId !== undefined
  )?.builderSessionId ?? null

const fastOf = async (page: Page, sessionId: string): Promise<string | null> => {
  const options = await page.evaluate((id) => window.moly.getOptions(id), sessionId)
  const fast = options.find(({ id }) => id === 'fast')
  return fast?.type === 'select' ? fast.currentValue : null
}

test('fast mode reaches the builder that starts while it is on, and turning it off and on reaches it while it runs', async () => {
  const launched = await launch(seedProject)
  const { page } = launched
  try {
    await openOrchestrator(page)
    await setFastMode(page, 'on')
    // The fake builder holds its turn on HOLD, so it is still running while fast mode changes.
    const composer = page.getByRole('textbox', { name: t('chat.composerLabel') })
    await composer.fill(tool('add_goal', { goal: 'HOLD' }))
    await composer.press('Enter')
    await expect.poll(() => builderId(page)).not.toBeNull()
    const builder = (await builderId(page)) ?? ''

    await expect.poll(() => fastOf(page, builder)).toBe('on')

    await setFastMode(page, 'off')
    await expect.poll(() => fastOf(page, builder)).toBe('off')
    expect(
      (await page.evaluate(() => window.moly.getOrchestrator('project'))).settings.fastMode
    ).toBeNull()

    await setFastMode(page, 'on')
    await expect.poll(() => fastOf(page, builder)).toBe('on')
    const state = await page.evaluate(() => window.moly.getState())
    expect(state.sessions.find(({ id }) => id === builder)?.status).toBe('running')
  } finally {
    await close(launched)
  }
})

// The fake builder commits one file and ends its turn; the alpha check then holds its turn on HOLD
// while beta passes, so the builder waits between turns and the checker runs while fast mode changes.
test('the Tasks panel chip turns fast mode on and off for the running builder and checker', async () => {
  const launched = await launchOrchestrated(
    {
      'fake-replies.json': JSON.stringify([
        { when: 'with alpha', text: 'HOLD' },
        {
          when: 'with beta',
          text: tool('report_check', { item: 'W1', step: 'beta', fresh: true, findings: [] })
        }
      ])
    },
    ({ settings }) => {
      settings.taskChecks = 'Build flow'
    }
  )
  const { page } = launched
  const goal = "SH printf 'hello\\n' > hello.txt && git add hello.txt && git commit -qm 'Add hello'"
  const row = page
    .getByRole('region', { name: t('orchestrator.tasks'), exact: true })
    .getByRole('listitem', { name: goal })
  // The chip names itself by what it shows: "Fast mode" while off, "Fast · on" while on.
  const choose = async (chip: string, choice: string): Promise<void> => {
    await page.getByRole('button', { name: chip, exact: true }).click()
    await page
      .getByRole('menu', { name: t('orchestrator.fastMode.menu') })
      .getByRole('menuitemradio', { name: choice })
      .click()
  }
  const runningChecker = async (): Promise<string | null> =>
    (await page.evaluate(() => window.moly.getState())).sessions.find(
      ({ checker, status }) => checker?.step === 'alpha' && status === 'running'
    )?.id ?? null
  // The builder waits between turns while its checker runs.
  const statuses = async (builder: string, checker: string): Promise<string[]> => {
    const { sessions } = await page.evaluate(() => window.moly.getState())
    return [builder, checker].map(
      (id) => sessions.find((session) => session.id === id)?.status ?? ''
    )
  }
  const fastMark = row.getByText(t('orchestrator.fastMode.taskFast'), { exact: true })
  try {
    await openOrchestrator(page)
    const composer = page.getByRole('textbox', { name: t('chat.composerLabel') })
    await composer.fill(tool('add_goal', { goal }))
    await composer.press('Enter')
    await expect.poll(runningChecker, TURN).not.toBeNull()
    const checker = (await runningChecker()) ?? ''
    const builder = (await builderId(page)) ?? ''

    await choose(t('orchestrator.fastMode.chip'), t('orchestrator.fastMode.on'))
    for (const id of [builder, checker]) await expect.poll(() => fastOf(page, id)).toBe('on')
    await expect(fastMark).toBeVisible()
    expect(await statuses(builder, checker)).toEqual(['idle', 'running'])

    await choose(t('orchestrator.fastMode.chipOn'), t('orchestrator.fastMode.off'))
    for (const id of [builder, checker]) await expect.poll(() => fastOf(page, id)).toBe('off')
    await expect(fastMark).toHaveCount(0)
    expect(await statuses(builder, checker)).toEqual(['idle', 'running'])
  } finally {
    await close(launched)
  }
})
