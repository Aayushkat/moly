import { vi } from 'vitest'

const frames = new Map<number, FrameRequestCallback>()
let nextFrame = 0

export function stubAnimationFrames(): void {
  frames.clear()
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    frames.set(++nextFrame, callback)
    return nextFrame
  })
  vi.stubGlobal('cancelAnimationFrame', (id: number) => frames.delete(id))
}

export function runFrame(): void {
  const pending = [...frames.values()]
  frames.clear()
  pending.forEach((callback) => callback(0))
}
