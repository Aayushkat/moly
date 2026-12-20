import { expect, test } from '@playwright/test'
import { t } from '../src/renderer/src/strings/t'
import { boxOf, close, openOrchestrator } from './launch'
import { launchOrchestrated } from './skill-flow-fixture'

const WIDTH = 960
const HEIGHT = 600
const TURNS = 6
const SUBPIXEL = 0.5

test(`with the Tasks panel open in a ${WIDTH}px window, a chat long enough for the rail keeps rail, transcript and Tasks apart and the rail card inside the window`, async () => {
  const launched = await launchOrchestrated(
    { 'package.json': JSON.stringify({ scripts: { test: 'true' } }) },
    () => undefined
  )
  const { page, app } = launched
  try {
    await app.evaluate(
      ({ BrowserWindow }, [width, height]) =>
        BrowserWindow.getAllWindows()[0].setSize(width, height),
      [WIDTH, HEIGHT]
    )
    await expect.poll(() => page.evaluate(() => window.innerWidth)).toBe(WIDTH)
    await openOrchestrator(page)

    const transcript = page.getByRole('region', { name: t('chat.transcript') })
    const tasks = page.getByRole('region', { name: t('orchestrator.tasks'), exact: true })
    await expect(tasks).toBeVisible()

    const before = await boxOf(transcript)

    const composer = page.getByRole('textbox', { name: t('chat.composerLabel') })
    for (let turn = 1; turn <= TURNS; turn++) {
      const label = `turn-${turn}`
      await composer.fill(`echo ${label}\nsecond line\nthird line\nfourth line\nfifth line`)
      await composer.press('Enter')
      await expect(transcript.getByText(`echo: echo ${label}`)).toBeVisible()
      await expect(page.getByRole('button', { name: t('chat.stop') })).toHaveCount(0)
    }

    const rail = page.locator('[data-chat-rail]')
    const ticks = page.locator('[data-turn-tick]')
    await expect(ticks).toHaveCount(TURNS)

    const railBox = await boxOf(rail)
    const transcriptBox = await boxOf(transcript)
    expect(Math.abs(transcriptBox.x - before.x)).toBeLessThanOrEqual(SUBPIXEL)
    expect(Math.abs(transcriptBox.width - before.width)).toBeLessThanOrEqual(SUBPIXEL)
    const tasksBox = await boxOf(tasks)
    const right = (box: { x: number; width: number }): number => box.x + box.width
    expect(railBox.x).toBeGreaterThanOrEqual(-SUBPIXEL)
    expect(right(railBox)).toBeLessThanOrEqual(transcriptBox.x + SUBPIXEL)
    expect(right(railBox)).toBeLessThanOrEqual(tasksBox.x + SUBPIXEL)
    expect(right(transcriptBox)).toBeLessThanOrEqual(tasksBox.x + SUBPIXEL)
    expect(right(tasksBox)).toBeLessThanOrEqual(WIDTH + SUBPIXEL)

    await ticks.last().hover()
    const card = page.locator('[data-turn-card]')
    await expect(card).toBeVisible()
    const cardBox = await boxOf(card)
    const { innerWidth, innerHeight } = await page.evaluate(() => ({
      innerWidth: window.innerWidth,
      innerHeight: window.innerHeight
    }))
    expect(cardBox.x).toBeGreaterThanOrEqual(right(railBox) - SUBPIXEL)
    expect(right(cardBox)).toBeLessThanOrEqual(innerWidth + SUBPIXEL)
    expect(cardBox.y).toBeGreaterThanOrEqual(-SUBPIXEL)
    expect(cardBox.y + cardBox.height).toBeLessThanOrEqual(innerHeight + SUBPIXEL)
  } finally {
    await close(launched)
  }
})
