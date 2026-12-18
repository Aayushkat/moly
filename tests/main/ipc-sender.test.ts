import type { IpcMainInvokeEvent } from 'electron'
import { describe, expect, it } from 'vitest'
import { assertAppSender } from '../../src/main/ipc-sender'

describe('assertAppSender', () => {
  const mainFrame = {}
  const event = (id: number, frame: object | null): IpcMainInvokeEvent =>
    ({ sender: { id, mainFrame }, senderFrame: frame }) as IpcMainInvokeEvent
  it('accepts the app main frame', () => {
    expect(() => assertAppSender(event(1, mainFrame), 1)).not.toThrow()
  })
  it.each([
    ['preview', event(2, mainFrame), 1],
    ['subframe', event(1, {}), 1],
    ['missing frame', event(1, null), 1],
    ['missing window', event(1, mainFrame), null]
  ])('rejects %s', (_name, call, id) => {
    expect(() => assertAppSender(call, id)).toThrow('IPC from an untrusted frame')
  })
})
