import { expect, it } from 'vitest'
import { placeMenu, placePopover } from '../../src/renderer/src/popover-placement'

const viewport = { width: 1000, height: 700 }

it('opens above a trigger at the bottom of the sidebar, left-aligned with it', () => {
  expect(
    placePopover({ left: 50, right: 80, top: 660, bottom: 690 }, viewport, 'above', 320)
  ).toEqual({ left: 50, bottom: 44, width: 320, maxHeight: 648 })
})

it('opens beside a rail trigger and keeps its bottom edge inside the window', () => {
  expect(
    placePopover({ left: 4, right: 48, top: 660, bottom: 720 }, viewport, 'beside', 320)
  ).toEqual({ left: 52, bottom: 8, width: 320, maxHeight: 684 })
})

it('shifts left near the right edge and narrows to a window smaller than the card', () => {
  expect(
    placePopover({ left: 900, right: 930, top: 660, bottom: 690 }, viewport, 'above', 320).left
  ).toBe(672)
  expect(
    placePopover(
      { left: 10, right: 40, top: 300, bottom: 330 },
      { width: 250, height: 400 },
      'above',
      320
    )
  ).toMatchObject({ left: 8, width: 234, maxHeight: 288 })
})

it('opens a row menu below its button, right-aligned, upward when it would leave the window, and caps its height', () => {
  const menu = (height: number): { width: number; height: number } => ({ width: 176, height })
  expect(placeMenu({ left: 276, right: 300, top: 100, bottom: 124 }, menu(80), viewport)).toEqual({
    left: 124,
    width: 176,
    top: 128,
    maxHeight: 564
  })
  expect(placeMenu({ left: 276, right: 300, top: 640, bottom: 664 }, menu(80), viewport)).toEqual({
    left: 124,
    width: 176,
    bottom: 64,
    maxHeight: 628
  })
  expect(placeMenu({ left: 971, right: 995, top: 40, bottom: 64 }, menu(700), viewport)).toEqual({
    left: 816,
    width: 176,
    top: 68,
    maxHeight: 624
  })
})

it('hangs a choice menu right-aligned past the left edge of a 400px panel, left-aligned when the window ends there', () => {
  expect(
    placeMenu(
      { left: 620, right: 700, top: 200, bottom: 228 },
      { width: 260, height: 120 },
      viewport
    )
  ).toEqual({ left: 440, width: 260, top: 232, maxHeight: 460 })
  expect(
    placeMenu(
      { left: 24, right: 110, top: 200, bottom: 228 },
      { width: 260, height: 120 },
      viewport
    )
  ).toMatchObject({ left: 24, width: 260 })
})

it('keeps a choice menu inside the window near its right edge and narrows it to a smaller window', () => {
  expect(
    placeMenu(
      { left: 980, right: 1100, top: 200, bottom: 228 },
      { width: 260, height: 120 },
      viewport
    )
  ).toMatchObject({ left: 732 })
  expect(
    placeMenu(
      { left: 40, right: 120, top: 200, bottom: 228 },
      { width: 260, height: 120 },
      { width: 200, height: 700 }
    )
  ).toMatchObject({ left: 8, width: 184 })
})

it('opens a choice menu upward from a trigger at the bottom of the window', () => {
  expect(
    placeMenu(
      { left: 600, right: 700, top: 600, bottom: 628 },
      { width: 260, height: 200 },
      viewport
    )
  ).toEqual({ left: 440, width: 260, bottom: 104, maxHeight: 588 })
})

it('keeps the 470px limits table inside a window narrower than it, beside the collapsed rail', () => {
  expect(
    placePopover(
      { left: 4, right: 48, top: 500, bottom: 540 },
      { width: 420, height: 560 },
      'beside',
      470
    )
  ).toEqual({ left: 8, bottom: 20, width: 404, maxHeight: 532 })
})
