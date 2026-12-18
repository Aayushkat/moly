import { expect, test } from '@playwright/test'
import { RECORD_JPEGS, crops, jpegs, openFixture, type FixtureRun } from './frontend-fixture'

type Rect = { x: number; y: number; width: number; height: number }

interface PageShape {
  head: string[]
  rules: number[]
  hovered: number
}

function shapeOf(fixture: FixtureRun): Promise<PageShape> {
  return fixture.preview.eval(`(() => ({
    head: Array.from(document.head.children, (element) => element.outerHTML),
    rules: Array.from(document.styleSheets, (sheet) => sheet.cssRules.length),
    hovered: document.querySelectorAll('[data-moly-hover]').length
  }))()`)
}

function displayOf(fixture: FixtureRun, testId: string): Promise<string> {
  return fixture.preview.eval(
    `getComputedStyle(document.querySelector('[data-testid=${testId}]')).display`
  )
}

function exists(fixture: FixtureRun, testId: string): Promise<boolean> {
  return fixture.preview.eval(`!!document.querySelector('[data-testid=${testId}]')`)
}

function unhovered(fixture: FixtureRun, testId: string): Promise<boolean> {
  return fixture.preview.eval(
    `!document.querySelector('[data-testid=${testId}]').matches(':hover')`
  )
}

function spinnerClock(
  fixture: FixtureRun
): Promise<{ playState: string; pending: boolean; spinner: number; timeline: number }> {
  return fixture.preview.eval(`(() => {
    const spinner = document.querySelector('[data-testid=spinner]').getAnimations()[0];
    return {
      playState: spinner.playState,
      pending: spinner.pending,
      spinner: Number(spinner.currentTime),
      timeline: Number(document.timeline.currentTime)
    };
  })()`)
}

test('freeze and draw', async () => {
  test.setTimeout(180000)
  const fixture = await openFixture()
  try {
    const { page, app } = fixture.launched
    await app.evaluate(RECORD_JPEGS)
    const panel = page.getByRole('region', { name: 'Preview', exact: true })
    const dock = page.getByRole('region', { name: 'Frontend pins' })
    const pin = (n: number): ReturnType<typeof dock.getByRole> =>
      dock.getByRole('listitem', { name: `Pin ${n}`, exact: true })
    const freeze = dock.getByRole('button', { name: 'Freeze' })

    await panel.getByRole('button', { name: 'Frontend', exact: true }).click()
    const select = dock.getByRole('button', { name: 'Select' })
    await select.click()
    await expect(select).toHaveAttribute('aria-pressed', 'true')
    const before = await shapeOf(fixture)
    expect(before.hovered).toBe(0)

    const hover = async (selector: string): Promise<void> => {
      const point = await fixture.preview.centerOf(selector)
      await fixture.preview.move(point.x, point.y)
      await expect
        .poll(() => fixture.preview.eval('document.querySelector(":hover") !== null'))
        .toBe(true)
    }

    await hover('[data-testid=css-trigger]')
    await expect.poll(() => displayOf(fixture, 'css-menu')).toBe('block')
    await fixture.preview.key('F')
    await expect(freeze).toHaveAttribute('aria-pressed', 'true')
    await fixture.preview.move(5, 5)
    await expect.poll(() => unhovered(fixture, 'css-trigger')).toBe(true)
    expect(await displayOf(fixture, 'css-menu')).toBe('block')
    await fixture.preview.key('F')
    await expect(freeze).toHaveAttribute('aria-pressed', 'false')
    await expect.poll(() => displayOf(fixture, 'css-menu')).toBe('none')
    expect(await shapeOf(fixture)).toEqual(before)

    await hover('[data-testid=js-trigger]')
    await expect.poll(() => exists(fixture, 'js-menu')).toBe(true)
    await freeze.click()
    await expect(freeze).toHaveAttribute('aria-pressed', 'true')
    await fixture.preview.move(5, 5)
    await expect.poll(() => unhovered(fixture, 'js-trigger')).toBe(true)
    expect(await exists(fixture, 'js-menu')).toBe(true)

    await expect.poll(async () => (await spinnerClock(fixture)).pending).toBe(false)
    const held = await spinnerClock(fixture)
    expect(held.playState).toBe('paused')
    await expect
      .poll(async () => (await spinnerClock(fixture)).timeline)
      .toBeGreaterThan(held.timeline)
    expect((await spinnerClock(fixture)).spinner).toBe(held.spinner)

    await fixture.preview.click('[data-testid=card-action]')
    await expect(dock.getByRole('listitem')).toHaveCount(1)
    await expect(pin(1)).toContainText(/src\/Card\.tsx:\d+/)

    await freeze.click()
    await expect(freeze).toHaveAttribute('aria-pressed', 'false')
    await expect
      .poll(async () => (await spinnerClock(fixture)).spinner)
      .toBeGreaterThan(held.spinner)
    await expect.poll(() => exists(fixture, 'js-menu')).toBe(false)
    expect(await shapeOf(fixture)).toEqual(before)

    await fixture.preview.eval('window.scrollTo({ top: 500, behavior: "instant" })')
    expect(await fixture.preview.eval<number>('window.scrollY')).toBe(500)
    const button = await fixture.preview.eval<Rect>(`(() => {
      const { x, y, width, height } = document.querySelector('[data-testid=cta]').getBoundingClientRect();
      return { x, y, width, height };
    })()`)
    const centre = {
      x: Math.round(button.x + button.width / 2),
      y: Math.round(button.y + button.height / 2)
    }
    expect(centre.y).toBeGreaterThan(0)
    await fixture.preview.drag(centre, centre)
    await expect(pin(2)).toContainText('button.px-3')
    await expect(pin(2)).not.toContainText('Crop')

    const arrowTool = dock.getByRole('button', { name: 'Arrow' })
    await arrowTool.click()
    await expect(arrowTool).toHaveAttribute('aria-pressed', 'true')
    const tail = { x: centre.x + 90, y: centre.y + 60 }
    await fixture.preview.drag(tail, centre)
    await expect(pin(2)).toContainText('Crop')
    await expect(pin(2)).toContainText('Drawn ×1')
    expect(await fixture.preview.eval<number>('window.scrollY')).toBe(500)
    const [crop] = await crops(fixture)
    const [arrowCrop] = await jpegs(fixture)
    const scale = crop.image.width / (await fixture.preview.eval<number>('innerWidth'))
    const arrow = {
      left: Math.min(tail.x, centre.x) * scale,
      top: Math.min(tail.y, centre.y) * scale,
      right: Math.max(tail.x, centre.x) * scale,
      bottom: Math.max(tail.y, centre.y) * scale
    }
    expect(crop.rect.x).toBeLessThanOrEqual(arrow.left)
    expect(crop.rect.y).toBeLessThanOrEqual(arrow.top)
    expect(crop.rect.x + crop.rect.width).toBeGreaterThanOrEqual(arrow.right)
    expect(crop.rect.y + crop.rect.height).toBeGreaterThanOrEqual(arrow.bottom)
    expect(arrowCrop.drawnPixels).toBeGreaterThan(0)
    expect(arrowCrop.outlinePixels).toBe(0)

    await dock.getByRole('button', { name: 'Whole page' }).click()
    await expect(pin(3)).toContainText('Snapshot')
    expect(await jpegs(fixture)).toHaveLength(2)
    const outlineTool = dock.getByRole('button', { name: 'Outline' })
    await outlineTool.click()
    await expect(outlineTool).toHaveAttribute('aria-pressed', 'true')
    await fixture.preview.drag({ x: 40, y: 40 }, { x: 300, y: 200 })
    await expect(pin(3)).toContainText('Drawn ×1')
    await expect.poll(async () => (await jpegs(fixture)).length).toBe(3)
    const snapshot = (await jpegs(fixture))[2]
    expect(snapshot.width).toBeLessThanOrEqual(640)
    expect(snapshot.height).toBeLessThanOrEqual(400)
    expect(snapshot.drawnPixels).toBeGreaterThan(0)
    expect(snapshot.outlinePixels).toBe(0)
    await expect(pin(3).getByText('Snapshot')).toHaveCount(1)

    await panel.getByRole('button', { name: 'Frontend', exact: true }).click()
    await expect(dock).toHaveCount(0)
    expect(await shapeOf(fixture)).toEqual(before)
    expect(
      await app.evaluate(({ webContents }) =>
        webContents.getAllWebContents().some((wc) => wc.debugger.isAttached())
      )
    ).toBe(false)
  } finally {
    await fixture.close()
  }
})
