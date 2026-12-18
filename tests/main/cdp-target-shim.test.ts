import { describe, expect, it, vi, type Mock } from 'vitest'
import { CdpTargetShim } from '../../src/main/preview/cdp/target-shim'

interface ShimHarness {
  shim: CdpTargetShim
  emit: Mock
  forward: Mock<() => Promise<{ sessionId: string }>>
  page: { url: string; title: string }
}

function setup(): ShimHarness {
  const emit = vi.fn()
  const forward = vi.fn(async () => ({ sessionId: 'second' }))
  const page = { url: 'https://preview.test', title: 'Preview' }
  const shim = new CdpTargetShim(
    { targetId: 'page', browserContextId: 'space' },
    { page: () => page, forward },
    emit
  )
  return { shim, emit, forward, page }
}

describe('CDP target shim', () => {
  it('exposes one live page and discovers its synthetic tab and page', async () => {
    const { shim, emit, page, forward } = setup()
    page.title = 'Updated'
    expect(await shim.handle('Target.getTargets', {}, 'browser')).toMatchObject({
      targetInfos: [{ targetId: 'page', type: 'page', title: 'Updated', url: page.url }]
    })
    expect(await shim.handle('Target.getBrowserContexts', {}, 'browser')).toEqual({
      browserContextIds: []
    })
    await shim.handle('Target.setDiscoverTargets', { discover: true }, 'browser')
    expect(emit.mock.calls.map(([event]) => event.params.targetInfo.type)).toEqual(['tab', 'page'])
    expect(
      await shim.handle('Target.getTargetInfo', { targetId: 'tab-page' }, 'browser')
    ).toMatchObject({ targetInfo: { type: 'tab' } })
    expect(forward).not.toHaveBeenCalled()
  })

  it('attaches the page under a tab only once, or directly when tabs are excluded', async () => {
    const { shim, emit } = setup()
    await shim.handle('Target.setAutoAttach', { autoAttach: true, filter: [{}] }, 'browser')
    await shim.handle('Target.setAutoAttach', { autoAttach: true }, 'tab')
    await shim.handle('Target.setAutoAttach', { autoAttach: true }, 'tab')
    expect(emit.mock.calls.map(([event]) => [event.params.sessionId, event.sessionId])).toEqual([
      ['moly-tab', undefined],
      ['moly-page', 'moly-tab']
    ])
    const direct = setup()
    await direct.shim.handle('Target.setAutoAttach', { autoAttach: true }, 'browser')
    expect(direct.emit).toHaveBeenCalledWith(
      expect.objectContaining({ params: expect.objectContaining({ sessionId: 'moly-page' }) })
    )
    expect(await shim.handle('Runtime.runIfWaitingForDebugger', {}, 'tab')).toEqual({})
  })

  it('tracks only trusted child events and removes descendant sessions with their parent', async () => {
    const { shim, emit, forward } = setup()
    shim.fromDebugger('Target.attachedToTarget', { sessionId: 'child' }, undefined)
    shim.fromDebugger('Target.attachedToTarget', { sessionId: 'grandchild' }, 'child')
    shim.fromDebugger('Target.attachedToTarget', { sessionId: 'foreign' }, 'unknown')
    shim.fromDebugger('Target.detachedFromTarget', { sessionId: 'child' }, 'unknown')
    expect(shim.scopeOf('child')).toBe('child')
    expect(shim.scopeOf('foreign')).toBeNull()
    await shim.handle('Target.detachFromTarget', { sessionId: 'child' }, 'browser')
    expect(forward).toHaveBeenCalledWith('Target.detachFromTarget', { sessionId: 'child' })
    shim.fromDebugger('Target.detachedFromTarget', { sessionId: 'child' }, undefined)
    expect(shim.scopeOf('child')).toBeNull()
    expect(shim.scopeOf('grandchild')).toBeNull()
    emit.mockClear()
    shim.fromDebugger('Runtime.consoleAPICalled', {}, 'grandchild')
    expect(emit).not.toHaveBeenCalled()
    await shim.handle('Target.detachFromTarget', { sessionId: 'unknown' }, 'browser')
    expect(forward).toHaveBeenCalledTimes(1)
  })
})
