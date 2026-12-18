import { EventEmitter } from 'node:events'
import { vi, type Mock } from 'vitest'

export interface FakeDebugger extends EventEmitter {
  attach: Mock<() => void>
  detach: Mock<() => void>
  isAttached(): boolean
  sendCommand: Mock<(method: string, params?: unknown, sessionId?: string) => Promise<unknown>>
}

export interface FakePreviewWebContents extends EventEmitter {
  debugger: FakeDebugger
  isDestroyed: Mock<() => boolean>
  isFocused: Mock<() => boolean>
  getURL(): string
  getTitle(): string
  setBackgroundThrottling: Mock<(throttling: boolean) => void>
}

export function fakePreviewWebContents(): FakePreviewWebContents {
  let attached = false
  const debuggerApi = Object.assign(new EventEmitter(), {
    attach: vi.fn(() => {
      attached = true
    }),
    detach: vi.fn(() => {
      attached = false
    }),
    isAttached: () => attached,
    sendCommand: vi.fn<(method: string, params?: unknown, sessionId?: string) => Promise<unknown>>(
      async (method) =>
        method === 'Target.getTargetInfo'
          ? { targetInfo: { targetId: 'page', browserContextId: 'space' } }
          : { forwarded: true }
    )
  })
  const wc = Object.assign(new EventEmitter(), {
    debugger: debuggerApi,
    isDestroyed: vi.fn(() => false),
    isFocused: vi.fn(() => true),
    getURL: () => 'https://preview.test',
    getTitle: () => 'Preview',
    setBackgroundThrottling: vi.fn<(throttling: boolean) => void>()
  })
  return wc
}
