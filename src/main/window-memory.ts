import { readFileSync } from 'node:fs'
import type { BrowserWindow, Rectangle } from 'electron'
import { z } from 'zod'
import { writeAtomically } from './atomic-write'
import { hasCode } from './errno'
import type { SavedWindow } from './window-placement'

const SAVE_DELAY_MS = 500

const savedWindowSchema = z.object({
  bounds: z.object({
    x: z.number().int(),
    y: z.number().int(),
    width: z.number().int().positive(),
    height: z.number().int().positive()
  }),
  displayId: z.number(),
  maximized: z.boolean()
}) satisfies z.ZodType<SavedWindow>

// A missing or damaged file only costs the remembered place, so it opens at the default one. Any other
// read error is thrown for the caller to log.
export function readSavedWindow(file: string): SavedWindow | null {
  let text: string
  try {
    text = readFileSync(file, 'utf8')
  } catch (error) {
    if (hasCode(error, 'ENOENT')) return null
    throw error
  }
  try {
    return savedWindowSchema.safeParse(JSON.parse(text)).data ?? null
  } catch {
    return null
  }
}

export type RememberedWindow = Pick<
  BrowserWindow,
  | 'on'
  | 'removeListener'
  | 'getNormalBounds'
  | 'isMaximized'
  | 'isFullScreen'
  | 'isMinimized'
  | 'isDestroyed'
>

export function rememberWindow(options: {
  window: RememberedWindow
  file: string
  displayIdOf: (bounds: Rectangle) => number
  failed: (error: unknown) => void
}): { flush(): Promise<void> } {
  const { window, file, displayIdOf, failed } = options
  let timer: NodeJS.Timeout | undefined
  // Writes land in the order they were asked for; each caller hears of its own write's failure.
  let writing = Promise.resolve()
  // Full screen and minimized are passing states: the place to reopen at is the one before them. On
  // macOS getNormalBounds reports the full-screen size while full screen.
  const save = (): Promise<void> => {
    timer = undefined
    if (window.isDestroyed() || window.isFullScreen() || window.isMinimized()) return writing
    const bounds = window.getNormalBounds()
    const saved: SavedWindow = {
      bounds,
      displayId: displayIdOf(bounds),
      maximized: window.isMaximized()
    }
    const text = JSON.stringify(saved)
    const write = writing.then(() => writeAtomically(file, text))
    writing = write.catch(() => undefined)
    return write
  }
  const later = (): void => {
    clearTimeout(timer)
    timer = setTimeout(() => void save().catch(failed), SAVE_DELAY_MS)
  }
  window.on('resize', later)
  window.on('move', later)
  window.on('maximize', later)
  window.on('unmaximize', later)
  return {
    /** Saves the current place now and stops listening; rejects when that last write fails. */
    flush: () => {
      window.removeListener('resize', later)
      window.removeListener('move', later)
      window.removeListener('maximize', later)
      window.removeListener('unmaximize', later)
      clearTimeout(timer)
      return save()
    }
  }
}
