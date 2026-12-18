import { ChildProcess, spawn } from 'node:child_process'
import { PassThrough } from 'node:stream'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  refreshShellPath,
  resolveShellEnv,
  windowsEnvResolver,
  type WindowsEnvResolver
} from '../../src/main/agents/shell-path'
import type { RunReg } from '../../src/main/env/windows-registry'

vi.mock('node:child_process', async (importOriginal) => ({
  ...(await importOriginal<typeof import('node:child_process')>()),
  spawn: vi.fn()
}))

beforeEach(() => {
  vi.stubEnv('MOLY_RESOLVING_SHELL_ENV', '')
})

afterEach(() => {
  vi.mocked(spawn).mockReset()
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
})

// A shell that prints output and never exits on its own.
function shellPrinting(output: string, pid?: number): void {
  vi.mocked(spawn).mockImplementation(() => {
    const child = Object.assign(new ChildProcess(), { pid, stdout: new PassThrough() })
    queueMicrotask(() => child.stdout.write(output))
    return child
  })
}

it('retries a failed shell lookup, coalesces callers and caches only success', async () => {
  vi.stubEnv('PATH', '/fallback')
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  vi.mocked(spawn).mockImplementation(() => {
    const child = Object.assign(new ChildProcess(), { stdout: new PassThrough() })
    queueMicrotask(() => child.emit('error', new Error('shell failed')))
    return child
  })
  expect((await resolveShellEnv('/test-shell'))['PATH']).toBe('/fallback')
  shellPrinting('__MOLY_SHELL_ENV__PATH=/login\0__MOLY_SHELL_ENV__')
  const [first, second] = await Promise.all([
    resolveShellEnv('/test-shell'),
    resolveShellEnv('/test-shell')
  ])
  expect(first['PATH']).toBe('/login')
  expect(second).toEqual(first)
  first['PATH'] = '/changed'
  expect((await resolveShellEnv('/test-shell'))['PATH']).toBe('/login')
  expect(spawn).toHaveBeenCalledTimes(2)
})

it('refreshShellPath reads the login shell again and keeps that PATH', async () => {
  shellPrinting('__MOLY_SHELL_ENV__PATH=/before\0__MOLY_SHELL_ENV__')
  expect((await resolveShellEnv('/refresh-shell'))['PATH']).toBe('/before')
  shellPrinting('__MOLY_SHELL_ENV__PATH=/after\0__MOLY_SHELL_ENV__')
  expect(await refreshShellPath('/refresh-shell')).toBe('/after')
  expect((await resolveShellEnv('/refresh-shell'))['PATH']).toBe('/after')
  expect(spawn).toHaveBeenCalledTimes(2)
})

it('terminates a shell that keeps running after printing its env', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'], fakeNodeBuiltins: true })
  let alive = true
  const kill = vi.spyOn(process, 'kill').mockImplementation((_pid, signal) => {
    if (!alive) throw Object.assign(new Error('gone'), { code: 'ESRCH' })
    if (signal === 'SIGKILL') alive = false
    return true
  })
  shellPrinting('noise__MOLY_SHELL_ENV__PATH=/login\0__MOLY_SHELL_ENV__', 4321)
  expect((await resolveShellEnv('/lingering-shell'))['PATH']).toBe('/login')
  expect(kill).toHaveBeenCalledWith(-4321, 'SIGTERM')
  expect(kill).not.toHaveBeenCalledWith(-4321, 'SIGKILL')
  await vi.advanceTimersByTimeAsync(2000)
  expect(kill).toHaveBeenCalledWith(-4321, 'SIGKILL')
  await vi.advanceTimersByTimeAsync(50)
  expect(vi.getTimerCount()).toBe(0)
})

it('gives up on a shell whose output passes the cap without waiting for the deadline', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'], fakeNodeBuiltins: true })
  vi.stubEnv('PATH', '/fallback')
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  shellPrinting(`__MOLY_SHELL_ENV__${'x'.repeat(5_000_000)}`)
  expect((await resolveShellEnv('/noisy-shell'))['PATH']).toBe('/fallback')
  expect(warn).toHaveBeenCalledWith(expect.stringContaining('more than'))
})

describe('the Windows environment', () => {
  const USER_KEY = 'HKCU\\Environment'
  const processEnv = {
    Path: 'C:\\Windows\\system32;C:\\old',
    SystemRoot: 'C:\\Windows',
    Anthropic_Api_Key: 'x'
  }

  function registry(
    userPath: string | Error,
    machinePath: string | Error = 'C:\\Windows\\system32'
  ): RunReg {
    const output = (key: string, path: string | Error): Promise<string> =>
      path instanceof Error
        ? Promise.reject(path)
        : Promise.resolve(`\r\n${key}\r\n    Path    REG_EXPAND_SZ    ${path}\r\n`)
    return vi.fn((args: string[]) =>
      args[1] === USER_KEY
        ? output('HKEY_CURRENT_USER\\Environment', userPath)
        : output(
            'HKEY_LOCAL_MACHINE\\SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Environment',
            machinePath
          )
    )
  }

  function resolver(run: RunReg, env: NodeJS.ProcessEnv = processEnv): WindowsEnvResolver {
    return windowsEnvResolver({ run, processEnv: env })
  }

  it('returns upper-case names and the registry PATH ahead of the inherited one', async () => {
    const env = await resolver(registry('C:\\Tools')).resolve()
    expect(env).toEqual({
      PATH: 'C:\\Windows\\system32;C:\\Tools;C:\\old',
      SYSTEMROOT: 'C:\\Windows',
      ANTHROPIC_API_KEY: 'x'
    })
  })

  it('reads the registry once within 30 s and again after', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    const run = registry('C:\\Tools')
    const { resolve } = resolver(run)
    const [first, second] = await Promise.all([resolve(), resolve()])
    first['PATH'] = 'changed'
    vi.advanceTimersByTime(29_999)
    expect((await resolve())['PATH']).toBe(second['PATH'])
    expect(run).toHaveBeenCalledTimes(2)
    vi.advanceTimersByTime(1)
    await resolve()
    expect(run).toHaveBeenCalledTimes(4)
  })

  it('refresh reads the registry again within 30 s and keeps that read; a caller already waiting gets the earlier read whole', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    const run = registry('C:\\Tools')
    const { resolve, refresh } = resolver(run)
    const waiting = resolve()
    vi.mocked(run).mockImplementation(registry('C:\\New'))
    const refreshed = await refresh()
    expect((await waiting)['PATH']).toBe('C:\\Windows\\system32;C:\\Tools;C:\\old')
    expect(refreshed['PATH']).toBe('C:\\Windows\\system32;C:\\New;C:\\old')
    vi.advanceTimersByTime(29_999)
    expect((await resolve())['PATH']).toBe(refreshed['PATH'])
    expect(run).toHaveBeenCalledTimes(4)
  })

  it('keeps the inherited PATH when both keys fail and reads again on the next call', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const run = registry(new Error('denied'), new Error('denied'))
    const { resolve } = resolver(run)
    expect((await resolve())['PATH']).toBe('C:\\Windows\\system32;C:\\old')
    await resolve()
    expect(run).toHaveBeenCalledTimes(4)
    expect(warn).toHaveBeenCalledWith(expect.stringContaining(USER_KEY))
  })

  it('still uses the key that was read when the other fails', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const run = registry('C:\\Tools', new Error('denied'))
    const { resolve } = resolver(run)
    expect((await resolve())['PATH']).toBe('C:\\Tools;C:\\Windows\\system32;C:\\old')
    await resolve()
    expect(run).toHaveBeenCalledTimes(2)
  })

  it('keeps the inherited PATH without the flag and never runs reg while resolving', async () => {
    const run = registry('C:\\Tools')
    const env = await resolver(run, { ...processEnv, MOLY_RESOLVING_SHELL_ENV: '1' }).resolve()
    expect(run).not.toHaveBeenCalled()
    expect(env['PATH']).toBe(processEnv.Path)
    expect(env).not.toHaveProperty('MOLY_RESOLVING_SHELL_ENV')
  })
})
