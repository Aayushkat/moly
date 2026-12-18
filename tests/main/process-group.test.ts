import { once } from 'node:events'
import { afterEach, expect, it, vi } from 'vitest'
import { terminateProcessGroup } from '../../src/main/agents/process-group'

afterEach(() => {
  vi.restoreAllMocks()
  vi.useRealTimers()
})

it('awaits group exit after escalating descendants that ignore SIGTERM', async () => {
  vi.useFakeTimers({ fakeNodeBuiltins: true })
  let alive = true
  const kill = vi.spyOn(process, 'kill').mockImplementation(() => {
    if (!alive) throw Object.assign(new Error('gone'), { code: 'ESRCH' })
    return true
  })
  let done = false
  const closing = terminateProcessGroup(12345).then(() => {
    done = true
  })
  await vi.advanceTimersByTimeAsync(1999)
  expect(done).toBe(false)
  expect(kill).toHaveBeenCalledWith(-12345, 'SIGTERM')
  expect(kill).not.toHaveBeenCalledWith(-12345, 'SIGKILL')
  await vi.advanceTimersByTimeAsync(1)
  expect(kill).toHaveBeenCalledWith(-12345, 'SIGKILL')
  expect(done).toBe(false)
  alive = false
  await vi.advanceTimersByTimeAsync(50)
  await closing
  expect(done).toBe(true)
  expect(vi.getTimerCount()).toBe(0)
})

it('does not report success when a group survives forced termination', async () => {
  vi.useFakeTimers({ fakeNodeBuiltins: true })
  vi.spyOn(process, 'kill').mockReturnValue(true)
  const closing = expect(terminateProcessGroup(12345)).rejects.toThrow('did not stop')
  await vi.advanceTimersByTimeAsync(4000)
  await closing
  expect(vi.getTimerCount()).toBe(0)
})

it('waits for a real Node descendant after its adapter leader exits on SIGTERM', async () => {
  const { spawn } = await import('node:child_process')
  const descendant =
    "process.on('SIGTERM', () => {}); process.stdout.write('ready'); setInterval(() => {}, 1000)"
  const leader = `require('node:child_process').spawn(process.execPath, ['-e', ${JSON.stringify(descendant)}], { stdio: ['ignore', 'inherit', 'inherit'] }); process.on('SIGTERM', () => process.exit(0)); setInterval(() => {}, 1000)`
  const child = spawn(process.execPath, ['-e', leader], {
    detached: true,
    stdio: ['ignore', 'pipe', 'ignore']
  })
  const closed = once(child, 'close')
  try {
    await once(child.stdout, 'data')
    vi.useFakeTimers({ fakeNodeBuiltins: true })
    let done = false
    const closing = terminateProcessGroup(child.pid).then(() => {
      done = true
    })
    await once(child, 'exit')
    expect(done).toBe(false)
    await vi.advanceTimersByTimeAsync(2000)
    await closed
    await vi.advanceTimersByTimeAsync(50)
    await closing
    expect(done).toBe(true)
    expect(vi.getTimerCount()).toBe(0)
  } finally {
    vi.useRealTimers()
    await terminateProcessGroup(child.pid)
  }
})
