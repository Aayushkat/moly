import { afterEach, expect, it, vi } from 'vitest'
import { BoundedProcesses, type BoundedEnd } from '../../src/main/process/bounded-processes'

const NODE = { command: process.execPath, args: [] }
// Prints its pid, then runs until stopped.
const HANG = ['-e', 'process.stdout.write(String(process.pid)); setInterval(() => {}, 1e6)']
const DEADLINE_MS = 60_000
const runs: BoundedProcesses[] = []

afterEach(async () => {
  vi.useRealTimers()
  await Promise.all(runs.splice(0).map((processes) => processes.dispose()))
})

function hang(processes: BoundedProcesses): { end: Promise<BoundedEnd>; pid: Promise<number> } {
  const pid = Promise.withResolvers<number>()
  const end = processes.run(NODE, HANG, {
    deadlineMs: DEADLINE_MS,
    onStdout: (chunk) => pid.resolve(Number(chunk.toString()))
  })
  return { end, pid: pid.promise }
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

function processes(): BoundedProcesses {
  const created = new BoundedProcesses()
  runs.push(created)
  return created
}

it('reports the exit code and passes the output on', async () => {
  const stderr: string[] = []
  const end = await processes().run(NODE, ['-e', 'console.error("no"); process.exit(3)'], {
    deadlineMs: DEADLINE_MS,
    onStderr: (chunk) => stderr.push(chunk.toString())
  })
  expect(end).toEqual({ kind: 'exit', code: 3 })
  expect(stderr.join('')).toBe('no\n')
})

it('stops a process still running at its deadline', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  const { end, pid } = hang(processes())
  const started = await pid
  vi.advanceTimersByTime(DEADLINE_MS)
  expect(await end).toEqual({ kind: 'deadline', stopError: null })
  expect(alive(started)).toBe(false)
})

it('stops every running process on dispose and starts none after it', async () => {
  const runner = processes()
  const { end, pid } = hang(runner)
  const started = await pid
  await runner.dispose()
  expect(await end).toEqual({ kind: 'killed' })
  expect(alive(started)).toBe(false)
  expect(await runner.run(NODE, HANG, { deadlineMs: DEADLINE_MS })).toEqual({ kind: 'killed' })
})
