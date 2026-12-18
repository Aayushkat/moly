import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  readSavedWindow,
  rememberWindow,
  type RememberedWindow
} from '../../src/main/window-memory'
import type { SavedWindow } from '../../src/main/window-placement'

const place: SavedWindow = {
  bounds: { x: 40, y: 60, width: 1100, height: 700 },
  displayId: 7,
  maximized: true
}

let dir: string
let file: string

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'window-memory-'))
  file = join(dir, 'window.json')
})

afterEach(async () => {
  vi.useRealTimers()
  await rm(dir, { recursive: true, force: true })
})

describe('readSavedWindow', () => {
  it('gives null when there is no file', () => {
    expect(readSavedWindow(file)).toBeNull()
  })

  it('gives null for a file that is not JSON or not a window record', async () => {
    await writeFile(file, '{"bounds":')
    expect(readSavedWindow(file)).toBeNull()
    await writeFile(file, JSON.stringify({ ...place, maximized: 'yes' }))
    expect(readSavedWindow(file)).toBeNull()
  })

  it('throws a read error other than a missing file', () => {
    expect(() => readSavedWindow(dir)).toThrow()
  })
})

function fakeWindow(state: {
  bounds: SavedWindow['bounds']
  fullScreen: boolean
  minimized?: boolean
}): RememberedWindow & { emit(): void } {
  const listeners = new Set<() => void>()
  const window = {
    on: (_event: string, listener: () => void) => listeners.add(listener),
    removeListener: (_event: string, listener: () => void) => listeners.delete(listener),
    getNormalBounds: () => state.bounds,
    isMaximized: () => place.maximized,
    isFullScreen: () => state.fullScreen,
    isMinimized: () => state.minimized ?? false,
    isDestroyed: () => false,
    emit: () => listeners.forEach((listener) => listener())
  }
  return window as unknown as RememberedWindow & { emit(): void }
}

describe('rememberWindow', () => {
  // Flushing a minimized window writes nothing new, so it resolves once the write in flight lands.
  it('writes the place once a move settles, and the reader gets it back', async () => {
    vi.useFakeTimers()
    const state = { bounds: place.bounds, fullScreen: false, minimized: false }
    const window = fakeWindow(state)
    const memory = rememberWindow({ window, file, displayIdOf: () => 7, failed: vi.fn() })
    window.emit()
    await vi.advanceTimersByTimeAsync(499)
    expect(readSavedWindow(file)).toBeNull()
    await vi.advanceTimersByTimeAsync(1)
    state.bounds = { x: 0, y: 0, width: 1000, height: 600 }
    state.minimized = true
    await memory.flush()
    expect(readSavedWindow(file)).toEqual(place)
  })

  it('keeps the place from before full screen', async () => {
    const state = { bounds: place.bounds, fullScreen: false }
    const failed = vi.fn()
    const memory = rememberWindow({ window: fakeWindow(state), file, displayIdOf: () => 7, failed })
    await memory.flush()
    state.bounds = { x: 0, y: 0, width: 3000, height: 2000 }
    state.fullScreen = true
    await memory.flush()
    expect(readSavedWindow(file)).toEqual(place)
    expect(failed).not.toHaveBeenCalled()
  })

  it('stops listening once flushed', async () => {
    vi.useFakeTimers()
    const state = { bounds: place.bounds, fullScreen: false }
    const window = fakeWindow(state)
    const memory = rememberWindow({ window, file, displayIdOf: () => 7, failed: vi.fn() })
    vi.useRealTimers()
    await memory.flush()
    vi.useFakeTimers()
    state.bounds = { x: 0, y: 0, width: 1000, height: 600 }
    window.emit()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('reports a settled write that fails, and rejects a flush that fails', async () => {
    vi.useFakeTimers()
    const state = { bounds: place.bounds, fullScreen: false, minimized: false }
    const window = fakeWindow(state)
    const failed = vi.fn()
    const memory = rememberWindow({
      window,
      file: join(dir, 'missing', 'window.json'),
      displayIdOf: () => 7,
      failed
    })
    window.emit()
    await vi.advanceTimersByTimeAsync(500)
    state.minimized = true
    await memory.flush()
    expect(failed).toHaveBeenCalledOnce()
    state.minimized = false
    await expect(memory.flush()).rejects.toThrow()
  })
})
