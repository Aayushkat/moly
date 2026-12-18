export interface PopoverPlacement {
  left: number
  bottom: number
  width: number
  maxHeight: number
}

const GAP = 4
const POPOVER_MARGIN = 8

// CSS anchor positioning cannot cap the height to the window or keep the card on screen beside a
// rail, so it is computed here. Bottom-anchored so the height never has to be measured: the card grows upward and scrolls
// once it would leave the window.
export function placePopover(
  anchor: Pick<DOMRect, 'left' | 'right' | 'top' | 'bottom'>,
  viewport: { width: number; height: number },
  side: 'above' | 'beside',
  preferredWidth: number
): PopoverPlacement {
  const width = fittedWidth(preferredWidth, viewport.width)
  const wantedLeft = side === 'above' ? anchor.left : anchor.right + GAP
  const bottom = Math.min(
    side === 'above' ? anchor.top - GAP : anchor.bottom,
    viewport.height - POPOVER_MARGIN
  )
  return {
    left: Math.max(POPOVER_MARGIN, Math.min(wantedLeft, viewport.width - width - POPOVER_MARGIN)),
    bottom: viewport.height - bottom,
    width,
    maxHeight: Math.max(0, bottom - POPOVER_MARGIN)
  }
}

export type MenuPlacement = { left: number; width: number; maxHeight: number } & (
  { top: number } | { bottom: number }
)

export function fittedWidth(preferredWidth: number, viewportWidth: number): number {
  return Math.min(preferredWidth, viewportWidth - 2 * POPOVER_MARGIN)
}

// Fixed so a scrolling parent cannot clip the menu.
export function placeMenu(
  anchor: Pick<DOMRect, 'left' | 'right' | 'top' | 'bottom'>,
  menu: { width: number; height: number },
  viewport: { width: number; height: number }
): MenuPlacement {
  const width = fittedWidth(menu.width, viewport.width)
  const wantedLeft = anchor.right - width >= POPOVER_MARGIN ? anchor.right - width : anchor.left
  const left = Math.max(
    POPOVER_MARGIN,
    Math.min(wantedLeft, viewport.width - width - POPOVER_MARGIN)
  )
  const below = viewport.height - POPOVER_MARGIN - anchor.bottom - GAP
  const above = anchor.top - GAP - POPOVER_MARGIN
  return menu.height > below && above > below
    ? { left, width, bottom: viewport.height - anchor.top + GAP, maxHeight: above }
    : { left, width, top: anchor.bottom + GAP, maxHeight: Math.max(0, below) }
}
