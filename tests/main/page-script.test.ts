import { runInNewContext } from 'node:vm'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { assemblePageScript, runInPage } from '../../src/main/preview/page-script'

describe('page-script', () => {
  afterEach(() => vi.useRealTimers())

  it('assembles declarations and returns the entry result in a fresh context', () => {
    function echo(a: unknown, b: unknown): unknown[] {
      return [b, a]
    }
    expect(String(echo).startsWith('function ')).toBe(true)
    expect(runInNewContext(assemblePageScript([echo], 'echo', [1, 'x']))).toEqual(['x', 1])
    const args = [1, 'x"; throw new Error("injected") //']
    expect(runInNewContext(assemblePageScript([echo], 'echo', args))).toEqual([args[1], 1])
    function double(n: number): number {
      return n * 2
    }
    function entry(n: number): number {
      return double(n) + 1
    }
    expect(runInNewContext(assemblePageScript([double, entry], 'entry', [3]))).toBe(7)
  })

  it('rejects at the deadline when the page never answers', async () => {
    vi.useFakeTimers()
    const wc = { executeJavaScript: vi.fn(() => new Promise<unknown>(() => {})) }
    const result = runInPage(wc, 'script', 5000)
    const rejected = expect(result).rejects.toThrow('The page did not answer in time')
    await vi.advanceTimersByTimeAsync(4999)
    expect(vi.getTimerCount()).toBe(1)
    await vi.advanceTimersByTimeAsync(1)
    await rejected
    expect(wc.executeJavaScript).toHaveBeenCalledWith('script')
    expect(vi.getTimerCount()).toBe(0)
  })

  it('passes through results and failures and clears the deadline', async () => {
    vi.useFakeTimers()
    await expect(
      runInPage({ executeJavaScript: vi.fn().mockResolvedValue(42) }, 'script', 5000)
    ).resolves.toBe(42)
    const error = new Error('Page closed')
    await expect(
      runInPage({ executeJavaScript: vi.fn().mockRejectedValue(error) }, 'script', 5000)
    ).rejects.toBe(error)
    expect(vi.getTimerCount()).toBe(0)
  })
})
