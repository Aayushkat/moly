import { expect, it } from 'vitest'
import { sidebarColumn, titleSpacerWidth } from '../../src/renderer/src/rail-width'

it('widens the collapsed rail past the macOS window buttons', () => {
  expect(sidebarColumn(true, false, 'mac')).toBe(84)
  expect(titleSpacerWidth(false, 'mac')).toBe(84)
})

it('keeps the default spacing in full screen and for the expanded sidebar', () => {
  expect(sidebarColumn(true, true, 'mac')).toBe(64)
  expect(titleSpacerWidth(true, 'mac')).toBe(0)
  expect(sidebarColumn(false, false, 'mac')).toBe(248)
  expect(sidebarColumn(false, true, 'mac')).toBe(248)
})

it('gives Windows a 64 px rail whose title cell holds the menu button', () => {
  expect(sidebarColumn(true, false, 'windows')).toBe(64)
  expect(titleSpacerWidth(false, 'windows')).toBe(64)
  expect(titleSpacerWidth(true, 'windows')).toBe(64)
  expect(sidebarColumn(false, false, 'windows')).toBe(248)
})
