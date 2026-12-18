import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { describe, expect, it, vi, type Mock } from 'vitest'
import {
  readSleepDisabled,
  startSleepWatchdog,
  switchSleep,
  type RunSync,
  type SpawnWatchdog
} from '../../../src/main/lid/pmset'
import type { ChildProcess } from '../../../src/main/process/spawn'
import { tEnglish } from '../../../src/renderer/src/strings/t'

// The shape of execFileSync's error for a program that ran and exited non-zero.
function exited(status: number, stderr: string): Error {
  return Object.assign(new Error(`Command failed`), { status, stderr })
}

function fakeRun(result: string | Error): { run: RunSync; calls: string[][] } {
  const calls: string[][] = []
  const run: RunSync = (file, args) => {
    calls.push([file, ...args])
    if (result instanceof Error) throw result
    return result
  }
  return { run, calls }
}

describe('readSleepDisabled', () => {
  it('reads SleepDisabled from pmset -g', () => {
    const { run, calls } = fakeRun('System-wide power settings:\n SleepDisabled\t\t1\n')
    expect(readSleepDisabled(run)).toBe(true)
    expect(calls).toEqual([['/usr/bin/pmset', '-g']])
  })

  it('says pmset failed with its exit status', () => {
    const { run } = fakeRun(exited(1, 'pmset: error\n'))
    expect(() => readSleepDisabled(run)).toThrow(
      tEnglish('errors.macSleepCommandFailed', { command: 'pmset', code: '1' })
    )
  })
})

describe('switchSleep', () => {
  it.each([
    ['off', '1'],
    ['on', '0']
  ] as const)('switches sleep %s through sudo -n, which never prompts', (to, value) => {
    const { run, calls } = fakeRun('')
    expect(switchSleep(run, to)).toBe('switched')
    expect(calls).toEqual([['/usr/bin/sudo', '-n', '/usr/bin/pmset', '-a', 'disablesleep', value]])
  })

  it('reports refused when sudo wants a password', () => {
    const { run } = fakeRun(exited(1, 'sudo: a password is required\n'))
    expect(switchSleep(run, 'off')).toBe('refused')
  })

  it.each([
    ['pmset fails', 'pmset: Error setting disablesleep\n'],
    [
      'sudo warns, then pmset fails',
      'sudo: unable to resolve host mac: nodename nor servname provided\npmset: error\n'
    ]
  ])('throws when %s', (_case, stderr) => {
    const { run } = fakeRun(exited(1, stderr))
    expect(() => switchSleep(run, 'off')).toThrow(
      tEnglish('errors.macSleepCommandFailed', { command: 'sudo pmset', code: '1' })
    )
  })

  it('throws, not refused, when sudo is killed at the timeout', () => {
    const timedOut = Object.assign(new Error('spawnSync /usr/bin/sudo ETIMEDOUT'), {
      code: 'ETIMEDOUT',
      status: null,
      stderr: 'sudo: a password is required\n'
    })
    const { run } = fakeRun(timedOut)
    expect(() => switchSleep(run, 'on')).toThrow(
      tEnglish('errors.macSleepCommandFailed', { command: 'sudo pmset', code: 'ETIMEDOUT' })
    )
  })
})

function fakeWatchdog(stdin: PassThrough | null = new PassThrough()): {
  spawn: Mock<SpawnWatchdog>
  child: ChildProcess
  kill: Mock<(signal?: NodeJS.Signals) => boolean>
} {
  const kill = vi.fn<(signal?: NodeJS.Signals) => boolean>(() => true)
  const child = Object.assign(new EventEmitter(), { stdin, kill }) as unknown as ChildProcess
  return { spawn: vi.fn<SpawnWatchdog>(() => child), child, kill }
}

const MARKER = '/Users/a/Library/Application Support/Moly Lab/mac-sleep-off'

describe('startSleepWatchdog', () => {
  it('starts a shell that waits for the end of its input, then switches sleep on and deletes the marker', () => {
    const { spawn } = fakeWatchdog()
    startSleepWatchdog(spawn, "/Users/a/Library/Application Support/Moly Lab/it's", vi.fn())
    expect(spawn).toHaveBeenCalledWith('/bin/sh', [
      '-c',
      "read -r _; /usr/bin/sudo -n /usr/bin/pmset -a disablesleep 0 && exec /bin/rm -f -- '/Users/a/Library/Application Support/Moly Lab/it'\\''s'"
    ])
  })

  it('kills the shell before closing its input, so a stop switches nothing', () => {
    const stdin = new PassThrough()
    const { spawn, child, kill } = fakeWatchdog(stdin)
    const lost = vi.fn()
    const stop = startSleepWatchdog(spawn, MARKER, lost)
    let inputOpenAtKill = false
    kill.mockImplementation(() => {
      inputOpenAtKill = !stdin.destroyed
      return true
    })
    stop()
    expect(kill).toHaveBeenCalledWith('SIGKILL')
    expect(inputOpenAtKill).toBe(true)
    expect(stdin.destroyed).toBe(true)
    child.emit('exit', null, 'SIGKILL')
    expect(lost).not.toHaveBeenCalled()
    expect(child.listenerCount('exit') + child.listenerCount('error')).toBe(0)
  })

  it.each([
    ['exit', [1, null]],
    ['error', [new Error('spawn /bin/sh ENOENT')]]
  ] as const)('reports a watchdog lost on %s once and lets go of it', (event, args) => {
    const stdin = new PassThrough()
    const { spawn, child } = fakeWatchdog(stdin)
    const lost = vi.fn()
    startSleepWatchdog(spawn, MARKER, lost)
    child.emit(event, ...args)
    child.emit('exit', 1, null)
    expect(lost).toHaveBeenCalledTimes(1)
    expect(stdin.destroyed).toBe(true)
  })

  it('reports a watchdog that could not start for want of file descriptors, which has no pipe', () => {
    const { spawn, child } = fakeWatchdog(null)
    const lost = vi.fn()
    const stop = startSleepWatchdog(spawn, MARKER, lost)
    child.emit('error', Object.assign(new Error('spawn EMFILE'), { code: 'EMFILE' }))
    expect(lost).toHaveBeenCalledTimes(1)
    expect(stop).not.toThrow()
  })
})
