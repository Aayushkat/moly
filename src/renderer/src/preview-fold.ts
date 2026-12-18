export const FOLD_ORDER = [
  'separate',
  'scheme',
  'devices',
  'frontend',
  'openInBrowser',
  'full',
  'reload',
  'forward',
  'back'
] as const

export type ToolbarItem = (typeof FOLD_ORDER)[number]

// Widths mirror .pv-bar, .pv-url, .icon-btn and .seg in main.css; change them together.
export const MIN_URL_WIDTH = 120

const GAP = 2
const BAR_PADDING = 18
const ICON_BUTTON = 26
const ITEM_WIDTH: Record<ToolbarItem, number> = {
  separate: ICON_BUTTON,
  // The device and scheme groups share one wrapper whose inner gap is 2px wider than the bar's.
  scheme: 82,
  devices: 80,
  frontend: 72,
  openInBrowser: ICON_BUTTON,
  full: ICON_BUTTON,
  reload: ICON_BUTTON,
  forward: ICON_BUTTON,
  back: ICON_BUTTON
}
// The address, the spacer before the controls, and close never fold.
const FIXED_ITEMS = 3
const FIXED_WIDTH = BAR_PADDING + MIN_URL_WIDTH + ICON_BUTTON

/** `extras` are the widths of the bar's optional text items: the full-window title and the URL suggestion. */
export function rowWidth(hiddenCount: number, extras: readonly number[]): number {
  const shown = FOLD_ORDER.slice(hiddenCount)
  const menuButton = hiddenCount > 0 ? 1 : 0
  const items = FIXED_ITEMS + shown.length + menuButton + extras.length
  return (
    FIXED_WIDTH +
    menuButton * ICON_BUTTON +
    shown.reduce((sum, item) => sum + ITEM_WIDTH[item], 0) +
    extras.reduce((sum, width) => sum + width, 0) +
    (items - 1) * GAP
  )
}

// The fold makes room for an extra's whole text before the text starts to shrink.
export function untruncatedWidth(extra: {
  width: number
  hiddenText: number
  maxWidth: number
  margins: number
}): number {
  return Math.min(extra.width + extra.hiddenText, extra.maxWidth) + extra.margins
}

export function hiddenCount(barWidth: number, extras: readonly number[]): number {
  let count = 0
  while (count < FOLD_ORDER.length && rowWidth(count, extras) > barWidth) count += 1
  return count
}
