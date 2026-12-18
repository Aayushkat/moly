import { describe, expect, it, vi } from 'vitest'
import { PreviewLeases } from '../../src/main/preview/cdp/preview-leases'

describe('preview leases', () => {
  it('grants sibling sessions independently and releases only the ending session', () => {
    const onChange = vi.fn()
    const leases = new PreviewLeases({ onChange })
    const first = vi.fn()
    const second = vi.fn()
    leases.acquire('one', first)
    leases.acquire('two', second)
    expect(first).not.toHaveBeenCalled()
    expect(second).not.toHaveBeenCalled()
    leases.releaseSession('one')
    expect(first).toHaveBeenCalledOnce()
    expect(second).not.toHaveBeenCalled()
    expect(onChange).toHaveBeenLastCalledWith('one', false)
  })
  it('replaces only the same session connection and ignores an old release', () => {
    const onChange = vi.fn()
    const leases = new PreviewLeases({ onChange })
    const preempt = vi.fn()
    const first = leases.acquire('one', preempt)
    leases.acquire('one', vi.fn())
    expect(preempt).toHaveBeenCalledOnce()
    first.release()
    expect(onChange).toHaveBeenLastCalledWith('one', true)
  })
  it('disconnects the holder even when publishing the release fails', () => {
    const onChange = vi.fn()
    const leases = new PreviewLeases({ onChange })
    const preempt = vi.fn()
    leases.acquire('one', preempt)
    onChange.mockImplementationOnce(() => {
      throw new Error('publish failed')
    })
    expect(() => leases.releaseSession('one')).toThrow('publish failed')
    expect(preempt).toHaveBeenCalledOnce()
    expect(() => leases.acquire('one', vi.fn())).not.toThrow()
  })
})

it('reconciles leases even for sessions without preview entries', () => {
  const leases = new PreviewLeases()
  const removed = vi.fn()
  const kept = vi.fn()
  leases.acquire('removed', removed)
  leases.acquire('kept', kept)
  leases.reconcile(new Set(['kept']))
  expect(removed).toHaveBeenCalledOnce()
  expect(kept).not.toHaveBeenCalled()
})
