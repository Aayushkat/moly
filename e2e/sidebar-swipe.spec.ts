import { expect, test, type Locator, type Page } from '@playwright/test'
import { swipeOffset } from '../src/renderer/src/sidebar-swipe-model'
import { t } from '../src/renderer/src/strings/t'
import { close, launch, type Launched } from './launch'

interface Frame {
  at: number
  visible: number
  offset: number
  selected: string | null
  color: string
}

async function launchOnBoard(): Promise<{
  launched: Launched
  sidebar: Locator
  tabs: Locator
  next: Locator
}> {
  const launched = await launch()
  const { page } = launched
  await page.evaluate(async () => {
    await window.moly.createSpace('Second')
    const picked = await window.moly.pickRepo()
    if (!picked) throw new Error('The folder picker returned no repository')
    const { spaces } = await window.moly.getState()
    const project = await window.moly.addProject({
      repoPath: picked.repoPath,
      spaceId: spaces[0].id
    })
    await window.moly.createTask({
      projectId: project.id,
      title: 'Swipe target',
      agent: 'claude'
    })
  })
  const state = await page.evaluate(() => window.moly.getState())
  const sidebar = page.getByRole('navigation', { name: t('sidebar.label') })
  const tabs = sidebar.getByRole('group', { name: t('sidebar.boardAndSpaces') })
  const board = tabs.getByRole('button', { name: t('sidebar.boardAll'), exact: true })
  await board.click()
  await expect(board).toHaveAttribute('aria-current', 'page')
  await expect(tabs.getByRole('button', { name: 'Second', exact: true })).toBeVisible()
  const next = tabs.getByRole('button', { name: state.spaces[0].name, exact: true })
  return { launched, sidebar, tabs, next }
}

async function swipe(page: Page, sidebar: Locator, deltas: number[]): Promise<void> {
  for (const deltaX of deltas) {
    await sidebar.evaluate((nav, deltaX) => {
      nav.dispatchEvent(
        new WheelEvent('wheel', { deltaX, deltaY: 0, bubbles: true, cancelable: true })
      )
    }, deltaX)
    await page.clock.runFor(16)
  }
}

test('sidebar follows fingers and selects one neighbour at lift-off before the tail ends', async () => {
  const { launched, sidebar, tabs, next } = await launchOnBoard()
  const { page } = launched
  try {
    const now = Date.now()
    await page.clock.install({ time: now })
    await page.clock.pauseAt(now + 1000)
    await swipe(page, sidebar, [20, 30, 30, 30, 30])
    const pulled = await sidebar.evaluate((nav) => {
      const panel = nav.firstElementChild
      if (!(panel instanceof HTMLElement)) throw new Error('Missing sidebar panel')
      return { offset: new DOMMatrix(panel.style.transform).m41, width: nav.clientWidth }
    })
    expect(pulled.offset).toBeCloseTo(swipeOffset(0, 3, 140, pulled.width), 3)
    await swipe(page, sidebar, [25, 20, 15, 10, 5, 3])
    await expect(next).toHaveAttribute('aria-current', 'page')
    await swipe(page, sidebar, [2, 1, 1])
    await expect(next).toHaveAttribute('aria-current', 'page')
    await expect(tabs.locator('[aria-current="page"]')).toHaveCount(1)
  } finally {
    await close(launched)
  }
})

// One synthetic wheel event per animation frame, sampled at the start of the next frame so each
// sample shows what the previous frame painted, including transitions in flight.
async function sampleSwipe(sidebar: Locator): Promise<Frame[]> {
  const deltas = [
    6, 12, 16, 20, 22, 19, 21, 18, 20, 17, 13, 19, 17, 15, 13, 11, 9, 7, 6, 5, 4, 3, 3, 2, 2, 1, 1,
    1
  ]
  return sidebar.evaluate(
    (nav, deltas) =>
      new Promise<Frame[]>((resolve, reject) => {
        const panel = nav.firstElementChild
        const frame = nav.closest('.window-frame')
        if (!(panel instanceof HTMLElement) || !frame)
          return reject(new Error('Missing sidebar panel or window frame'))
        const frames: Frame[] = []
        const tick = (at: number): void => {
          const outer = nav.getBoundingClientRect()
          const inner = panel.getBoundingClientRect()
          const selected = nav.querySelector('[aria-current="page"]')
          frames.push({
            at,
            visible:
              (Math.min(outer.right, inner.right) - Math.max(outer.left, inner.left)) / outer.width,
            offset: inner.left - outer.left,
            selected: selected?.getAttribute('aria-label') ?? selected?.textContent ?? null,
            color: getComputedStyle(frame).getPropertyValue('--space-color')
          })
          const delta = deltas[frames.length - 1]
          if (delta !== undefined)
            nav.dispatchEvent(
              new WheelEvent('wheel', {
                deltaX: delta,
                deltaY: 0,
                bubbles: true,
                cancelable: true
              })
            )
          if (frames.length < deltas.length + 40) requestAnimationFrame(tick)
          else resolve(frames)
        }
        requestAnimationFrame(tick)
      }),
    deltas
  )
}

for (const appearance of ['light', 'dark'] as const) {
  test(`a swipe keeps the sidebar filled, slides the next space in and crossfades its color over about 200 ms · ${appearance}`, async () => {
    const { launched, sidebar, next } = await launchOnBoard()
    const { page } = launched
    try {
      await page.evaluate((appearance) => window.moly.updateSettings({ appearance }), appearance)
      const frames = await sampleSwipe(sidebar)
      await expect(next).toHaveAttribute('aria-current', 'page')
      expect(Math.min(...frames.map(({ visible }) => visible))).toBeGreaterThan(0.5)
      const switched = frames.findIndex(({ selected }) => selected !== frames[0].selected)
      expect(switched).toBeGreaterThan(0)
      const slide = frames.slice(switched)
      const landed = slide.findIndex(({ offset }) => Math.abs(offset) < 0.5)
      expect(slide[0].offset).toBeGreaterThan(15)
      expect(landed).toBeGreaterThan(0)
      expect(slide[landed].at - slide[0].at).toBeGreaterThan(80)
      expect(slide[landed].at - slide[0].at).toBeLessThan(260)
      for (const [i, { offset }] of slide.slice(1, landed + 1).entries()) {
        expect(offset).toBeLessThanOrEqual(slide[i].offset)
        expect(slide[i].offset - offset).toBeLessThan(slide[0].offset * 0.6)
      }
      const from = frames[switched - 1].color
      const to = frames[frames.length - 1].color
      expect(from).not.toBe(to)
      const blended = frames.filter(({ color }) => color !== from && color !== to)
      expect(blended.length).toBeGreaterThanOrEqual(3)
      const settled = slide.findIndex(({ color }) => color === to)
      expect(slide[settled].at - slide[0].at).toBeLessThan(260)
    } finally {
      await close(launched)
    }
  })
}

test('with reduced motion a swipe switches the space without a slide or a crossfade', async () => {
  const { launched, sidebar, next } = await launchOnBoard()
  const { page } = launched
  try {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    const frames = await sampleSwipe(sidebar)
    await expect(next).toHaveAttribute('aria-current', 'page')
    const switched = frames.findIndex(({ selected }) => selected !== frames[0].selected)
    expect(switched).toBeGreaterThan(0)
    expect(Math.abs(frames[switched + 1].offset)).toBeLessThan(0.5)
    const from = frames[switched - 1].color
    const to = frames[frames.length - 1].color
    expect(from).not.toBe(to)
    for (const { color } of frames) {
      expect([from, to]).toContain(color)
    }
  } finally {
    await close(launched)
  }
})
