import { expect, it } from 'vitest'
import { MIN_PREVIEW_WIDTH } from '../../src/shared/types'
import {
  FOLD_ORDER,
  hiddenCount,
  rowWidth,
  untruncatedWidth
} from '../../src/renderer/src/preview-fold'

it('hides nothing when the whole row fits', () => {
  expect(hiddenCount(2000, [])).toBe(0)
})

it('starts folding only once the address would drop below its minimum width; the menu button costs one icon so the first fold moves two', () => {
  expect(hiddenCount(rowWidth(0, []), [])).toBe(0)
  expect(hiddenCount(rowWidth(0, []) - 1, [])).toBe(2)
})

it('folds one more group each time the bar narrows past the next threshold', () => {
  for (let count = 2; count <= FOLD_ORDER.length; count += 1) {
    expect(hiddenCount(rowWidth(count, []), [])).toBe(count)
  }
})

it('keeps close and the menu button on the row at the narrowest width the panel allows', () => {
  const count = hiddenCount(MIN_PREVIEW_WIDTH, [])
  expect(count).toBeGreaterThan(0)
  expect(rowWidth(count, [])).toBeLessThanOrEqual(MIN_PREVIEW_WIDTH)
})

it('counts the title and URL suggestion, folding navigation too when they need the room', () => {
  const extras = [120, 60]
  const count = hiddenCount(MIN_PREVIEW_WIDTH, extras)
  expect(count).toBeGreaterThan(FOLD_ORDER.indexOf('openInBrowser'))
  expect(rowWidth(count, extras)).toBeLessThanOrEqual(MIN_PREVIEW_WIDTH)
  expect(hiddenCount(rowWidth(0, []), [40])).toBeGreaterThan(0)
})

it('measures an extra at its untruncated width, capped by its max width, plus its margins', () => {
  expect(untruncatedWidth({ width: 40, hiddenText: 100, maxWidth: Infinity, margins: 4 })).toBe(144)
  expect(untruncatedWidth({ width: 40, hiddenText: 300, maxWidth: 240, margins: 4 })).toBe(244)
})
