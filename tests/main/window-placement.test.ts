import { describe, expect, it } from 'vitest'
import {
  MIN_WINDOW_HEIGHT,
  MIN_WINDOW_WIDTH,
  windowPlacement,
  type PlacementDisplay,
  type SavedWindow
} from '../../src/main/window-placement'

const main: PlacementDisplay = { id: 1, workArea: { x: 0, y: 25, width: 1920, height: 1055 } }
const side: PlacementDisplay = { id: 2, workArea: { x: 1920, y: 0, width: 1600, height: 900 } }
const cramped: PlacementDisplay = { id: 4, workArea: { x: 0, y: 0, width: 800, height: 500 } }

function saved(overrides: Partial<SavedWindow> = {}): SavedWindow {
  return {
    bounds: { x: 100, y: 100, width: 1200, height: 800 },
    displayId: 1,
    maximized: false,
    ...overrides
  }
}

describe('windowPlacement', () => {
  it('opens centred at the default size when nothing is saved', () => {
    expect(windowPlacement(null, [main], main)).toEqual({
      bounds: { x: 320, y: 143, width: 1280, height: 820 },
      maximized: false
    })
  })

  it('keeps a saved place on a display that is still there', () => {
    expect(windowPlacement(saved(), [main, side], main)).toEqual({
      bounds: { x: 100, y: 100, width: 1200, height: 800 },
      maximized: false
    })
  })

  it('keeps a window dragged mostly off the display while its title strip is visible', () => {
    const dragged = saved({ bounds: { x: 1800, y: 600, width: 1200, height: 800 } })
    expect(windowPlacement(dragged, [main], main).bounds).toEqual({
      x: 1800,
      y: 600,
      width: 1200,
      height: 800
    })
  })

  it('centres on the main display when the saved display is gone', () => {
    const onSide = saved({ bounds: { x: 2200, y: 100, width: 1200, height: 800 }, displayId: 2 })
    expect(windowPlacement(onSide, [main], main).bounds).toEqual({
      x: 360,
      y: 153,
      width: 1200,
      height: 800
    })
  })

  it('centres when the title strip is hidden below the display', () => {
    const hanging = saved({ bounds: { x: 100, y: 1075, width: 1200, height: 800 } })
    expect(windowPlacement(hanging, [main], main).bounds.y).toBe(153)
  })

  it('finds the window by geometry when the display id changed', () => {
    const renumbered = saved({
      displayId: 99,
      bounds: { x: 2000, y: 100, width: 1200, height: 800 }
    })
    expect(windowPlacement(renumbered, [main, side], main).bounds).toEqual({
      x: 2000,
      y: 100,
      width: 1200,
      height: 800
    })
  })

  describe('a window whose title strip is on two displays', () => {
    const spanning = { x: 1500, y: 100, width: 1700, height: 1000 }

    it('is fitted to the saved display first', () => {
      const placement = windowPlacement(
        saved({ bounds: spanning, displayId: 2 }),
        [main, side],
        main
      )
      expect(placement.bounds).toEqual({ x: 1920, y: 0, width: 1600, height: 900 })
    })

    it('is fitted to the first display holding it when the saved id is unknown', () => {
      const placement = windowPlacement(
        saved({ bounds: spanning, displayId: 99 }),
        [main, side],
        main
      )
      expect(placement.bounds).toEqual(spanning)
    })
  })

  it('shrinks a window bigger than its display to the work area', () => {
    const big = saved({ bounds: { x: 0, y: 25, width: 4000, height: 3000 } })
    expect(windowPlacement(big, [main], main).bounds).toEqual({
      x: 0,
      y: 25,
      width: 1920,
      height: 1055
    })
  })

  it('brings a shrunk window back inside the display', () => {
    const wide = saved({ bounds: { x: -3000, y: 100, width: 4000, height: 800 } })
    expect(windowPlacement(wide, [main], main).bounds).toEqual({
      x: 0,
      y: 100,
      width: 1920,
      height: 800
    })
  })

  it('shrinks a window centred on a smaller main display', () => {
    const small: PlacementDisplay = { id: 3, workArea: { x: 0, y: 0, width: 1100, height: 700 } }
    const gone = saved({ displayId: 9, bounds: { x: 5000, y: 5000, width: 2000, height: 1500 } })
    expect(windowPlacement(gone, [small], small).bounds).toEqual({
      x: 0,
      y: 0,
      width: 1100,
      height: 700
    })
  })

  it('does not let a kept window sit above the top of the work area', () => {
    const high = saved({ bounds: { x: 100, y: 10, width: 1200, height: 800 } })
    expect(windowPlacement(high, [main], main).bounds.y).toBe(25)
  })

  describe('the minimum size', () => {
    it('is held for a saved window', () => {
      const tiny = saved({ bounds: { x: 100, y: 100, width: 300, height: 200 } })
      const { bounds } = windowPlacement(tiny, [main], main)
      expect([bounds.width, bounds.height]).toEqual([MIN_WINDOW_WIDTH, MIN_WINDOW_HEIGHT])
    })

    it('is held on a display smaller than it, pinned to the top-left', () => {
      expect(windowPlacement(null, [cramped], cramped).bounds).toEqual({
        x: 0,
        y: 0,
        width: MIN_WINDOW_WIDTH,
        height: MIN_WINDOW_HEIGHT
      })
    })
  })

  describe('a zoomed window', () => {
    it('stays zoomed on its display', () => {
      expect(windowPlacement(saved({ maximized: true }), [main], main).maximized).toBe(true)
    })

    it('stays zoomed after falling back to the main display', () => {
      const gone = saved({
        maximized: true,
        displayId: 2,
        bounds: { x: 2200, y: 0, width: 1200, height: 800 }
      })
      expect(windowPlacement(gone, [main], main).maximized).toBe(true)
    })
  })
})
