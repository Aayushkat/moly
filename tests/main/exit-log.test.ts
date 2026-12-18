import { EventEmitter } from 'node:events'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { t } from '../../src/renderer/src/strings/t'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const app = vi.hoisted(() => ({ emitter: null as EventEmitter | null, exit: vi.fn() }))
vi.mock('electron', async () => {
  const { EventEmitter } = await import('node:events')
  app.emitter = new EventEmitter()
  return { app: Object.assign(app.emitter, { exit: app.exit }) }
})

let proc: EventEmitter & { stdout: EventEmitter; stderr: EventEmitter }
let sandbox: string
let log: ReturnType<typeof vi.spyOn>

beforeEach(async () => {
  sandbox = await mkdtemp(join(tmpdir(), 'moly-exit-'))
  vi.stubEnv('MOLY_USER_DATA', sandbox)
  vi.resetModules()
  app.exit.mockClear()
  proc = Object.assign(new EventEmitter(), {
    stdout: new EventEmitter(),
    stderr: new EventEmitter()
  })
  log = vi.spyOn(console, 'error').mockImplementation(() => {})
  const { installExitLog } = await import('../../src/main/exit-log')
  installExitLog(proc)
})
afterEach(async () => {
  vi.unstubAllEnvs()
  await rm(sandbox, { recursive: true, force: true })
  app.emitter?.removeAllListeners()
  vi.restoreAllMocks()
})

it('logs an uncaught exception with its origin', () => {
  const error = new Error('boom')
  proc.emit('uncaughtExceptionMonitor', error, 'uncaughtException')
  expect(log).toHaveBeenCalledWith('Uncaught exception (uncaughtException)', error)
})

it('logs an unhandled rejection', () => {
  const reason = new Error('rejected')
  proc.emit('unhandledRejection', reason)
  expect(log).toHaveBeenCalledWith('Unhandled rejection', reason)
})

it('logs why a renderer or a child process went away', () => {
  app.emitter?.emit('render-process-gone', {}, {}, { reason: 'oom', exitCode: 9 })
  app.emitter?.emit('child-process-gone', {}, { type: 'GPU', reason: 'crashed', exitCode: 11 })
  expect(log).toHaveBeenCalledWith('Renderer process gone: oom (exit code 9)')
  expect(log).toHaveBeenCalledWith('GPU process gone: crashed (exit code 11)')
})

it('writes the exit reason on will-quit and the exit code on exit', () => {
  app.emitter?.emit('will-quit')
  proc.emit('exit', 3)
  expect(log.mock.calls).toEqual([
    ['Quitting (application menu, a signal or the system)'],
    ['Process exits with code 3']
  ])
})

it('keeps the lines in a file, because a launch from the Dock discards the console', async () => {
  proc.emit('uncaughtExceptionMonitor', new Error('boom'), 'uncaughtException')
  app.emitter?.emit('will-quit')
  const text = await readFile(join(sandbox, 'exit.log'), 'utf8')
  expect(text).toContain('Uncaught exception (uncaughtException) Error: boom')
  expect(text).toContain('Quitting (application menu, a signal or the system)')
})

const writeEio = (): Error => Object.assign(new Error('write EIO'), { code: 'EIO' })
const entries = async (): Promise<string[]> =>
  (await readFile(join(sandbox, 'exit.log'), 'utf8'))
    .split('\n')
    .filter((line) => /^\d{4}-/.test(line))

it('writes one entry when a console write fails after console.error returned', async () => {
  // A stream 'error' nobody handles becomes an uncaught exception, as in Node.
  log.mockImplementation(() => {
    if (log.mock.calls.length > 20) return
    queueMicrotask(() => {
      if (proc.stderr.listenerCount('error') > 0) proc.stderr.emit('error', writeEio())
      else proc.emit('uncaughtExceptionMonitor', writeEio(), 'uncaughtException')
    })
  })
  proc.emit('uncaughtExceptionMonitor', new Error('boom'), 'uncaughtException')
  await new Promise((resolve) => setImmediate(resolve))
  app.emitter?.emit('will-quit')
  expect(await entries()).toEqual([
    expect.stringContaining('Uncaught exception (uncaughtException) Error: boom'),
    expect.stringContaining('Quitting (application menu, a signal or the system)')
  ])
  expect(log).toHaveBeenCalledTimes(1)
})

it('writes the entry and lets nothing escape when formatting for the console throws', async () => {
  log.mockImplementation(() => {
    throw new Error('getter failed')
  })
  expect(() =>
    proc.emit('uncaughtExceptionMonitor', new Error('boom'), 'uncaughtException')
  ).not.toThrow()
  app.emitter?.emit('will-quit')
  expect(await entries()).toHaveLength(2)
  expect(log).toHaveBeenCalledTimes(2)
})

it('lets nothing escape when both the file and the console fail', async () => {
  await mkdir(join(sandbox, 'exit.log'))
  log.mockImplementation(() => {
    throw new Error('getter failed')
  })
  expect(() =>
    proc.emit('uncaughtExceptionMonitor', new Error('boom'), 'uncaughtException')
  ).not.toThrow()
  expect(log).toHaveBeenCalledTimes(2)
})

it('makes a hidden test copy log an uncaught exception and exit with a failure', async () => {
  const { exitTestCopyOnUncaughtException } = await import('../../src/main/exit-log')
  exitTestCopyOnUncaughtException(proc)
  proc.emit('uncaughtExceptionMonitor', new Error('boom'), 'uncaughtException')
  proc.emit('uncaughtException', new Error('boom'), 'uncaughtException')
  const text = await readFile(join(sandbox, 'exit.log'), 'utf8')
  expect(text).toContain('Uncaught exception (uncaughtException) Error: boom')
  expect(text).toContain('Test copy exits after an uncaught exception')
  expect(app.exit).toHaveBeenCalledWith(1)
})

it('keeps restart messages across module reloads until explicitly cleared', async () => {
  const { recordRestartProblem } = await import('../../src/main/exit-log')
  recordRestartProblem('First problem')
  recordRestartProblem('Second problem')
  vi.resetModules()
  const { readRestartProblems, clearRestartProblems } = await import('../../src/main/exit-log')
  expect(readRestartProblems()).toEqual(['First problem', 'Second problem'])
  expect(readRestartProblems()).toEqual(['First problem', 'Second problem'])
  clearRestartProblems()
  expect(readRestartProblems()).toEqual([])
  expect(() => clearRestartProblems()).not.toThrow()
})

it('reports a failure to persist restart problems', async () => {
  await mkdir(join(sandbox, 'restart-problems.jsonl'))
  const { recordRestartProblem } = await import('../../src/main/exit-log')
  expect(() => recordRestartProblem('not saved')).toThrow(t('restart.problemsSaveFailed'))
})

it.each(['{', '42'])(
  'reports unreadable pending problems without discarding them: %s',
  async (text) => {
    const file = join(sandbox, 'restart-problems.jsonl')
    await writeFile(file, text)
    const { readRestartProblems } = await import('../../src/main/exit-log')
    expect(() => readRestartProblems()).toThrow(t('restart.problemsReadFailed'))
    expect(await readFile(file, 'utf8')).toBe(text)
  }
)

it('reports a pending-file read failure', async () => {
  await mkdir(join(sandbox, 'restart-problems.jsonl'))
  const { readRestartProblems } = await import('../../src/main/exit-log')
  expect(() => readRestartProblems()).toThrow(t('restart.problemsReadFailed'))
})

it('caps the pending file at 50 lines', async () => {
  const { recordRestartProblem, readRestartProblems } = await import('../../src/main/exit-log')
  for (let i = 0; i < 55; i++) recordRestartProblem(`Problem ${i}`)
  expect(readRestartProblems()).toEqual(Array.from({ length: 50 }, (_, i) => `Problem ${i}`))
  expect(
    (await readFile(join(sandbox, 'restart-problems.jsonl'), 'utf8')).trimEnd().split('\n')
  ).toHaveLength(50)
})

it('reports a failure to clear pending problems', async () => {
  await mkdir(join(sandbox, 'restart-problems.jsonl'))
  const { clearRestartProblems } = await import('../../src/main/exit-log')
  expect(() => clearRestartProblems()).toThrow(t('restart.problemsReadFailed'))
})
