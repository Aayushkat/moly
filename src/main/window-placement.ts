import type { Display, Rectangle } from 'electron'

export type PlacementDisplay = Pick<Display, 'id' | 'workArea'>
type Size = Pick<Rectangle, 'width' | 'height'>

export interface SavedWindow {
  bounds: Rectangle
  displayId: number
  maximized: boolean
}

export type WindowPlacement = Omit<SavedWindow, 'displayId'>

export const MIN_WINDOW_WIDTH = 960
export const MIN_WINDOW_HEIGHT = 600
const DEFAULT_WINDOW_WIDTH = 1280
const DEFAULT_WINDOW_HEIGHT = 820

// A window counts as on a display while enough of its title strip is visible to grab and drag it back.
const TITLE_STRIP_HEIGHT = 40
const MIN_VISIBLE_WIDTH = 100
const MIN_VISIBLE_HEIGHT = 20

function overlap(aStart: number, aEnd: number, bStart: number, bEnd: number): number {
  return Math.max(0, Math.min(aEnd, bEnd) - Math.max(aStart, bStart))
}

function titleStripVisible(bounds: Rectangle, area: Rectangle): boolean {
  const width = overlap(bounds.x, bounds.x + bounds.width, area.x, area.x + area.width)
  const height = overlap(bounds.y, bounds.y + TITLE_STRIP_HEIGHT, area.y, area.y + area.height)
  return width >= MIN_VISIBLE_WIDTH && height >= MIN_VISIBLE_HEIGHT
}

function fitSize(size: Size, area: Rectangle): Size {
  return {
    width: Math.max(MIN_WINDOW_WIDTH, Math.min(size.width, area.width)),
    height: Math.max(MIN_WINDOW_HEIGHT, Math.min(size.height, area.height))
  }
}

// A window that cannot fit pins to the area's top-left so its title bar stays reachable.
function centred(size: Size, area: Rectangle): Rectangle {
  const fitted = fitSize(size, area)
  return {
    ...fitted,
    x: area.x + Math.max(0, Math.round((area.width - fitted.width) / 2)),
    y: area.y + Math.max(0, Math.round((area.height - fitted.height) / 2))
  }
}

// Display ids can change between sessions, so the saved id only decides which display is tried first.
function displayHoldingWindow(
  saved: SavedWindow,
  displays: readonly PlacementDisplay[]
): PlacementDisplay | undefined {
  const visible = (d: PlacementDisplay): boolean => titleStripVisible(saved.bounds, d.workArea)
  return displays.find((d) => d.id === saved.displayId && visible(d)) ?? displays.find(visible)
}

export function windowPlacement(
  saved: SavedWindow | null,
  displays: readonly PlacementDisplay[],
  primary: PlacementDisplay
): WindowPlacement {
  const home = saved && displayHoldingWindow(saved, displays)
  if (!saved || !home) {
    const size = saved?.bounds ?? { width: DEFAULT_WINDOW_WIDTH, height: DEFAULT_WINDOW_HEIGHT }
    return { bounds: centred(size, primary.workArea), maximized: saved?.maximized ?? false }
  }
  const area = home.workArea
  const size = fitSize(saved.bounds, area)
  return {
    bounds: {
      ...size,
      x: size.width >= area.width ? area.x : saved.bounds.x,
      y: size.height >= area.height ? area.y : Math.max(saved.bounds.y, area.y)
    },
    maximized: saved.maximized
  }
}
