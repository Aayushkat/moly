import { EventEmitter } from 'node:events'
import { describe, expect, it, vi, type Mock } from 'vitest'
import { rewriteMedia } from '../../src/main/preview/color-scheme-page'
import { ColorSchemeOverride } from '../../src/main/preview/color-scheme'
import type { MolyEvent } from '../../src/shared/types'

interface Setup {
  wc: EventEmitter & { executeJavaScript: Mock<(script: string) => Promise<unknown>> }
  events: MolyEvent[]
  override: ColorSchemeOverride
}

describe('color-scheme', () => {
  it('rewrites the matching scheme to a true query and the other to a false one', () => {
    expect(rewriteMedia('(prefers-color-scheme: dark)', 'dark')).toBe('(min-resolution: 0dppx)')
    expect(rewriteMedia('screen and (prefers-color-scheme: light)', 'dark')).toBe(
      'screen and (max-resolution: 0dppx)'
    )
    expect(rewriteMedia('not (prefers-color-scheme:dark)', 'light')).toBe(
      'not (max-resolution: 0dppx)'
    )
    expect(rewriteMedia('(min-width: 600px)', 'dark')).toBe('(min-width: 600px)')
  })

  function setup(answer: () => unknown = () => ({ rules: 3, crossOrigin: 1 })): Setup {
    const wc = Object.assign(new EventEmitter(), {
      executeJavaScript: vi.fn<(script: string) => Promise<unknown>>(async () => answer()),
      isDestroyed: () => false
    })
    const events: MolyEvent[] = []
    const override = new ColorSchemeOverride({
      webContentsFor: () => wc,
      emit: (event) => events.push(event)
    })
    return { wc, events, override }
  }

  it('moves the override and load watcher to the successor', async () => {
    const { wc, events, override } = setup()
    await override.set('old', 'dark')
    override.moveSession('old', 'next')
    events.length = 0
    wc.emit('did-finish-load')
    await vi.waitFor(() => expect(events).toHaveLength(1))
    expect(events[0]).toMatchObject({
      type: 'preview-scheme',
      scheme: { sessionId: 'next', scheme: 'dark' }
    })
    await override.set('next', null)
    expect(wc.listenerCount('did-finish-load')).toBe(0)
  })

  it('applies through the page, re-applies after each load and stops when turned off', async () => {
    const { wc, events, override } = setup()
    const state = await override.set('task', 'dark')
    expect(state).toEqual({
      sessionId: 'task',
      scheme: 'dark',
      rules: 3,
      crossOrigin: 1,
      notice: null
    })
    expect(wc.executeJavaScript.mock.calls[0][0]).toContain('applyColorScheme(...["dark"])')
    expect(events).toEqual([{ type: 'preview-scheme', scheme: state }])

    wc.emit('did-finish-load')
    await vi.waitFor(() => expect(wc.executeJavaScript).toHaveBeenCalledTimes(2))

    const off = await override.set('task', null)
    expect(off.scheme).toBe(null)
    expect(wc.executeJavaScript.mock.calls[2][0]).toContain('applyColorScheme(...[null])')
    wc.emit('did-finish-load')
    expect(wc.executeJavaScript).toHaveBeenCalledTimes(3)
    expect(wc.listenerCount('did-finish-load')).toBe(0)
  })

  function deferredSetup(): Setup & {
    replies: PromiseWithResolvers<unknown>[]
  } {
    const replies: PromiseWithResolvers<unknown>[] = []
    const s = setup(() => {
      const reply = Promise.withResolvers<unknown>()
      replies.push(reply)
      return reply.promise
    })
    return { ...s, replies }
  }

  it('publishes an in-flight scheme change for its successor', async () => {
    const { override, events, replies } = deferredSetup()
    const setting = override.set('old', 'dark')
    await vi.waitFor(() => expect(replies).toHaveLength(1))
    override.moveSession('old', 'next')
    replies[0].resolve({ rules: 2, crossOrigin: 0 })
    expect(await setting).toMatchObject({ sessionId: 'next', scheme: 'dark' })
    expect(events).toEqual([
      expect.objectContaining({ scheme: expect.objectContaining({ sessionId: 'next' }) })
    ])
  })

  it('an older request that succeeds after a newer one neither publishes nor replaces it', async () => {
    const { wc, events, override, replies } = deferredSetup()
    const dark = override.set('task', 'dark')
    const light = override.set('task', 'light')
    await vi.waitFor(() => expect(replies).toHaveLength(2))
    replies[1].resolve({ rules: 2, crossOrigin: 0 })
    await light
    replies[0].resolve({ rules: 1, crossOrigin: 0 })
    await dark
    expect(events.map((event) => event.type === 'preview-scheme' && event.scheme.scheme)).toEqual([
      'light'
    ])
    wc.emit('did-finish-load')
    await vi.waitFor(() => expect(wc.executeJavaScript).toHaveBeenCalledTimes(3))
    expect(wc.executeJavaScript.mock.calls[2][0]).toContain('applyColorScheme(...["light"])')
  })

  it('an older request that fails after a newer one succeeds keeps the newer watcher and state', async () => {
    const { wc, events, override, replies } = deferredSetup()
    const dark = override.set('task', 'dark')
    const light = override.set('task', 'light')
    await vi.waitFor(() => expect(replies).toHaveLength(2))
    replies[1].resolve({ rules: 2, crossOrigin: 0 })
    await light
    replies[0].reject(new Error('page gone'))
    await dark
    expect(events.map((event) => event.type === 'preview-scheme' && event.scheme.scheme)).toEqual([
      'light'
    ])
    expect(wc.listenerCount('did-finish-load')).toBe(1)
  })

  it('an older Off that finishes after a newer scheme leaves the scheme on', async () => {
    const { wc, events, override, replies } = deferredSetup()
    await (async () => {
      const first = override.set('task', 'dark')
      await vi.waitFor(() => expect(replies).toHaveLength(1))
      replies[0].resolve({ rules: 1, crossOrigin: 0 })
      await first
    })()
    const offRequest = override.set('task', null)
    const light = override.set('task', 'light')
    await vi.waitFor(() => expect(replies).toHaveLength(3))
    replies[2].resolve({ rules: 2, crossOrigin: 0 })
    await light
    replies[1].resolve({ rules: 0, crossOrigin: 0 })
    await offRequest
    expect(events.map((event) => event.type === 'preview-scheme' && event.scheme.scheme)).toEqual([
      'dark',
      'light'
    ])
    expect(wc.listenerCount('did-finish-load')).toBe(1)
  })

  it('reports a reply of the wrong shape and leaves the override off', async () => {
    const { wc, override } = setup(() => ({ rules: 'many' }))
    const state = await override.set('task', 'dark')
    expect(state.scheme).toBe(null)
    expect(state.notice).toBeTruthy()
    wc.emit('did-finish-load')
    expect(wc.executeJavaScript).toHaveBeenCalledTimes(1)
  })
})
