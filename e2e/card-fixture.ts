import { expect, type Locator, type Page } from '@playwright/test'
import { t } from '../src/renderer/src/strings/t'
import { sides, type Sides } from './frontend-fixture'

const CARD_WIDTHS = [960, 1280, 1800]
// Narrow and wide again: a card that left the corner must come back to it.
export const THERE_AND_BACK = [...CARD_WIDTHS, 960, 1800]

const SCROLLBAR_GAP = 16
// How far inside the transcript's right edge a point still lies on a classic scrollbar.
const SCROLLBAR_PROBE = 6

export const overlap = (a: Sides, b: Sides): boolean =>
  a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom

// A card leaves the composer free, and the chat's scrollbar along its whole length.
async function expectClearOfChat(page: Page, card: Locator): Promise<void> {
  const transcript = page.getByRole('region', { name: t('chat.transcript') })
  await expect
    .poll(async () => {
      const box = await sides(card)
      return {
        onComposer: overlap(box, await sides(page.locator('.composer'))),
        onScrollbar: box.right > (await sides(transcript)).right - SCROLLBAR_GAP
      }
    })
    .toEqual({ onComposer: false, onScrollbar: false })
  const covered = await transcript.evaluate((node, probe) => {
    const { right, top, bottom } = node.getBoundingClientRect()
    for (let y = top + 1; y < bottom; y += 8) {
      if (!node.contains(document.elementFromPoint(right - probe, y))) return y
    }
    return null
  }, SCROLLBAR_PROBE)
  expect(covered).toBeNull()
}

// Beside the composer, their bottom edges level.
async function inCorner(page: Page, card: Locator): Promise<boolean> {
  const box = await sides(card)
  const composer = await sides(page.locator('.composer'))
  return box.left >= composer.right && Math.abs(box.bottom - composer.bottom) <= 1
}

// `corner` is the width at which the card must be in the corner, and at no other.
export async function expectClearAtWidths(
  page: Page,
  card: Locator,
  widths = CARD_WIDTHS,
  corner?: number
): Promise<void> {
  for (const width of widths) {
    await page.setViewportSize({ width, height: 800 })
    await expectClearOfChat(page, card)
    if (corner !== undefined) {
      await expect.poll(() => inCorner(page, card)).toBe(width === corner)
    }
  }
}

// The card is out of sight while an agent's question waits in the transcript, and back after it.
export async function expectHiddenByQuestion(
  page: Page,
  card: Locator,
  sessionId: string
): Promise<void> {
  await page.evaluate(async (id) => {
    const state = await window.moly.getState()
    await window.moly.updateSpace(state.spaces[0].id, { permissionPolicy: 'ask' })
    await window.moly.sendPrompt(id, 'PERMISSION')
  }, sessionId)
  const question = page.getByRole('group', { name: t('permission.label') })
  await expect(question).toBeVisible()
  await expect(card).toBeHidden()
  await question.getByRole('button', { name: t('permission.allow') }).click()
  await expect(card).toBeVisible()
}
