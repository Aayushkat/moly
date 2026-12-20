import { expect, test } from '@playwright/test'
import { t } from '../src/renderer/src/strings/t'
import { boxOf, close, launch, openSpace, seedStartAccount } from './launch'
import { modBinding } from '../src/shared/shortcuts'
import { hostPlatform } from '../tests/test-home'

const TURNS = 16

test('at 130% chat text the rail hovers, jumps to and marks the message under the pointer', async () => {
  const launched = await launch(seedStartAccount)
  const { page } = launched
  try {
    await page.evaluate(async () => {
      const picked = await window.moly.pickRepo()
      if (!picked) throw new Error('Missing fixture repository')
      const state = await window.moly.getState()
      const project = await window.moly.addProject({
        repoPath: picked.repoPath,
        spaceId: state.spaces[0].id
      })
      await window.moly.createTask({ projectId: project.id, title: 'Rail zoom', agent: 'claude' })
    })
    await openSpace(page, 'Default')
    for (let step = 0; step < 3; step++) await page.keyboard.press(modBinding(hostPlatform, '='))
    await expect(page.locator('.chat-text')).toHaveCSS('zoom', '1.3')

    const composer = page.getByRole('textbox', { name: t('chat.composerLabel') })
    const transcript = page.getByRole('region', { name: t('chat.transcript') })
    for (let turn = 1; turn <= TURNS; turn++) {
      const label = `turn-${String(turn).padStart(2, '0')}`
      await composer.fill(
        `echo ${label}\nsecond line\nthird line\nfourth line\nfifth line\nsixth line`
      )
      await composer.press('Enter')
      await expect(transcript.getByText(`echo: echo ${label}`)).toBeVisible()
      await expect(page.getByRole('button', { name: t('chat.stop') })).toHaveCount(0)
    }

    const ticks = page.locator('[data-turn-tick]')
    await expect(ticks).toHaveCount(TURNS)
    const targetIndex = TURNS - 4
    const tick = ticks.nth(targetIndex)
    await tick.hover()
    await expect(page.locator('[data-turn-card]')).toContainText(
      t('chat.railPlace', { index: targetIndex + 1, count: TURNS })
    )
    const cardBox = await boxOf(page.locator('[data-turn-card]'))
    const tickBox = await boxOf(tick)
    expect(cardBox.x).toBeGreaterThanOrEqual(tickBox.x + tickBox.width)
    expect(cardBox.x + cardBox.width).toBeLessThanOrEqual(
      await page.evaluate(() => window.innerWidth)
    )

    await tick.click()
    const id = await tick.getAttribute('data-turn-tick')
    if (!id) throw new Error('Missing tick id')
    await expect
      .poll(() =>
        transcript.evaluate((viewport, messageId) => {
          const message = viewport.querySelector(`[data-message-id="${messageId}"]`)
          const column = viewport.firstElementChild
          if (!message || !column) throw new Error('Missing message or column')
          const padding = parseFloat(getComputedStyle(column).paddingTop) * column.currentCSSZoom
          return Math.abs(
            message.getBoundingClientRect().top - viewport.getBoundingClientRect().top - padding
          )
        }, id)
      )
      .toBeLessThanOrEqual(1)
    const visibleTurns = (): Promise<string[]> =>
      transcript.evaluate((viewport) => {
        const { top, bottom } = viewport.getBoundingClientRect()
        const starts = [...document.querySelectorAll<HTMLElement>('[data-turn-tick]')].map(
          (tick) => ({
            id: tick.dataset.turnTick ?? '',
            top:
              viewport
                .querySelector(`[data-message-id="${tick.dataset.turnTick}"]`)
                ?.getBoundingClientRect().top ?? Infinity
          })
        )
        return starts
          .filter(
            (start, index) => start.top < bottom && (starts[index + 1]?.top ?? Infinity) > top
          )
          .map((start) => start.id)
      })
    const markedTurns = (): Promise<string[]> =>
      page
        .locator('[data-turn-tick][data-on-screen]')
        .evaluateAll((ticks) => ticks.map((tick) => tick.getAttribute('data-turn-tick') ?? ''))
    const visible = await visibleTurns()
    expect(visible).toContain(id)
    await expect.poll(markedTurns).toEqual(visible)
  } finally {
    await close(launched)
  }
})
