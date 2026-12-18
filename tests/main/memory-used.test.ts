import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import {
  macMemorySample,
  MemoryProbe,
  memoryVerdict,
  osMemorySample,
  type GateVerdict
} from '../../src/main/agents/start-gate'

const exec = vi.hoisted(() => vi.fn())
vi.mock('node:child_process', () => ({
  execFile: Object.assign(() => {}, { [Symbol.for('nodejs.util.promisify.custom')]: exec })
}))

function vmStat(available: number): string {
  return `Mach Virtual Memory Statistics: (page size of 4096 bytes)
Pages free: ${available - 3}.
Pages inactive: 1.
Pages speculative: 1.
Pages purgeable: 1.
`
}

beforeEach(() => {
  vi.stubEnv('MOLY_MEMORY_USED_PCT', undefined)
  exec.mockReset().mockImplementation(async (file: string) => ({
    stdout: file === '/usr/bin/vm_stat' ? vmStat(6) : String(100 * 4096)
  }))
})
afterEach(() => vi.unstubAllEnvs())

async function verdict(probe = new MemoryProbe(macMemorySample())): Promise<GateVerdict> {
  return memoryVerdict(await probe.usedPct())
}

it.each([94, 95, 99])('gates a measured %s percent used', async (pct) => {
  exec.mockImplementation(async (file: string) => ({
    stdout: file === '/usr/bin/vm_stat' ? vmStat((100 - pct) * 10) : String(1000 * 4096)
  }))
  expect(await verdict()).toEqual(
    pct < 95 ? { ok: true } : { ok: false, reason: `Memory is ${pct}% full.` }
  )
  expect(exec).toHaveBeenCalledWith('/usr/sbin/sysctl', ['-n', 'hw.memsize'], {
    cwd: '/var/empty',
    timeout: 5000
  })
  expect(exec).toHaveBeenCalledWith('/usr/bin/vm_stat', [], { cwd: '/var/empty', timeout: 5000 })
  expect(exec).toHaveBeenCalledTimes(2)
})

it('uses override 99 without memory commands', async () => {
  vi.stubEnv('MOLY_MEMORY_USED_PCT', '99')
  expect(await verdict()).toEqual({ ok: false, reason: 'Memory is 99% full.' })
  expect(await new MemoryProbe(macMemorySample()).usedPct()).toBe(99)
  expect(exec).not.toHaveBeenCalled()
})

it.each(['/usr/sbin/sysctl', '/usr/bin/vm_stat'])('allows starts when %s fails', async (failed) => {
  exec.mockImplementation(async (file: string) => {
    if (file === failed) throw new Error('unavailable')
    return { stdout: file === '/usr/bin/vm_stat' ? vmStat(5) : String(100 * 4096) }
  })
  expect(await verdict()).toEqual({ ok: true })
})

it.each([
  ['/usr/sbin/sysctl', 'garbage'],
  ['/usr/sbin/sysctl', '0'],
  ['/usr/sbin/sysctl', '-1'],
  ['/usr/sbin/sysctl', 'Infinity'],
  ['/usr/bin/vm_stat', 'unreadable']
])('allows starts when %s returns %s', async (failed, output) => {
  exec.mockImplementation(async (file: string) => ({
    stdout: file === failed ? output : file === '/usr/bin/vm_stat' ? vmStat(5) : String(100 * 4096)
  }))
  expect(await verdict()).toEqual({ ok: true })
})

it('concurrent reads share one probe and total memory is read once', async () => {
  const probe = new MemoryProbe(macMemorySample())
  const [first, second] = await Promise.all([probe.usedPct(), probe.usedPct()])
  expect(second).toBe(first)
  expect(exec).toHaveBeenCalledTimes(2)
  exec.mockClear()
  expect(await probe.usedPct()).toBe(first)
  expect(exec).toHaveBeenCalledExactlyOnceWith('/usr/bin/vm_stat', [], {
    cwd: '/var/empty',
    timeout: 5000
  })
})

it('reads Windows memory from total and free memory without running a command', async () => {
  const probe = new MemoryProbe(osMemorySample({ totalmem: () => 16e9, freemem: () => 4e9 }))
  expect(await probe.usedPct()).toBe(75)
  expect(exec).not.toHaveBeenCalled()
})

it('allows starts when the sample is unusable, and the override wins over the sample', async () => {
  const unusable = new MemoryProbe(() => Promise.resolve(null))
  expect(await unusable.usedPct()).toBeNull()
  expect(await verdict(unusable)).toEqual({ ok: true })
  vi.stubEnv('MOLY_MEMORY_USED_PCT', '91')
  expect(await unusable.usedPct()).toBe(91)
})
