import { EventEmitter } from 'node:events'
import { execFile, spawn } from 'node:child_process'
import { afterEach, expect, it, vi } from 'vitest'
import {
  browserFileCommand,
  codeExeCandidates,
  editorCommand,
  findCodeExe,
  runOpenCommand
} from '../../src/main/desktop-open'

vi.mock('node:child_process', () => ({ execFile: vi.fn(), spawn: vi.fn() }))
afterEach(() => {
  vi.useRealTimers()
  vi.resetAllMocks()
})

function fakeChild(): EventEmitter & { unref: () => void; kill: () => boolean } {
  return Object.assign(new EventEmitter(), { unref: vi.fn(), kill: vi.fn(() => true) })
}

it('opens a file URL with the default browser through open on macOS, waiting for it', () => {
  expect(browserFileCommand('mac', '/Applications/Browser.app', 'file:///tmp/a.html#s')).toEqual({
    file: '/usr/bin/open',
    args: ['-a', '/Applications/Browser.app', 'file:///tmp/a.html#s'],
    wait: true
  })
})

it('starts the browser executable itself on Windows, without waiting', () => {
  const url = 'file:///C:/Users/a/my%20file.cmd#s'
  expect(browserFileCommand('windows', 'C:\\Program Files\\B\\b.exe', url)).toEqual({
    file: 'C:\\Program Files\\B\\b.exe',
    args: [url],
    wait: false
  })
})

it('opens the editor through open on macOS and through Code.exe on Windows', () => {
  expect(editorCommand('mac', '/skills/a', null)).toEqual({
    file: '/usr/bin/open',
    args: ['-a', 'Visual Studio Code', '/skills/a'],
    wait: true
  })
  expect(editorCommand('windows', 'C:\\x\\skill', null)).toBeNull()
  expect(editorCommand('windows', 'C:\\x\\skill', 'C:\\VS Code\\Code.exe')).toEqual({
    file: 'C:\\VS Code\\Code.exe',
    args: ['C:\\x\\skill'],
    wait: false
  })
})

const env = {
  PATH: 'C:\\Windows;D:\\Tools\\VS Code\\bin;relative\\bin',
  LOCALAPPDATA: 'C:\\Users\\a\\AppData\\Local',
  PROGRAMFILES: 'C:\\Program Files'
}

it('looks for Code.exe beside every bin folder on PATH, then in the install folders', () => {
  expect(codeExeCandidates(env)).toEqual([
    { exe: 'D:\\Tools\\VS Code\\Code.exe', marker: 'D:\\Tools\\VS Code\\bin\\code.cmd' },
    { exe: 'C:\\Users\\a\\AppData\\Local\\Programs\\Microsoft VS Code\\Code.exe' },
    { exe: 'C:\\Program Files\\Microsoft VS Code\\Code.exe' }
  ])
  expect(codeExeCandidates({})).toEqual([])
})

it('takes a PATH Code.exe only with code.cmd beside it, else the first installed one', async () => {
  const existing = (paths: string[]) => async (path: string) => paths.includes(path)
  const user = 'C:\\Users\\a\\AppData\\Local\\Programs\\Microsoft VS Code\\Code.exe'
  expect(await findCodeExe(env, existing(['D:\\Tools\\VS Code\\Code.exe', user]))).toBe(user)
  expect(
    await findCodeExe(
      env,
      existing(['D:\\Tools\\VS Code\\Code.exe', 'D:\\Tools\\VS Code\\bin\\code.cmd'])
    )
  ).toBe('D:\\Tools\\VS Code\\Code.exe')
  expect(await findCodeExe(env, existing([]))).toBeNull()
})

it('resolves a started program once it has started, without a timer or a kill', async () => {
  vi.useFakeTimers()
  const child = fakeChild()
  vi.mocked(spawn).mockReturnValue(child as never)
  const env = { PATH: 'C:\\fresh' }
  const opened = runOpenCommand(
    { file: 'C:\\b.exe', args: ['file:///C:/a.html'], wait: false },
    env
  )
  expect(spawn).toHaveBeenCalledWith(
    'C:\\b.exe',
    ['file:///C:/a.html'],
    expect.objectContaining({ stdio: 'ignore', env, windowsHide: false })
  )
  child.emit('spawn')
  await opened
  expect(child.unref).toHaveBeenCalled()
  const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined)
  expect(() => child.emit('error', new Error('later'))).not.toThrow()
  expect(logged).toHaveBeenCalled()
  expect(vi.getTimerCount()).toBe(0)
  vi.advanceTimersByTime(60_000)
  expect(child.kill).not.toHaveBeenCalled()
})

it('rejects when the program cannot start', async () => {
  const child = fakeChild()
  vi.mocked(spawn).mockReturnValue(child as never)
  const opened = runOpenCommand({ file: 'C:\\missing.exe', args: [], wait: false })
  child.emit('error', Object.assign(new Error('spawn failed'), { code: 'ENOENT' }))
  await expect(opened).rejects.toMatchObject({ code: 'ENOENT' })
})

it('runs a waiting command to its exit within 10 seconds and rejects on its failure', async () => {
  vi.mocked(execFile).mockImplementation(((...args: unknown[]) => {
    const callback = args.at(-1) as (error: Error | null) => void
    callback(Object.assign(new Error('exit 1'), { code: 1 }))
  }) as never)
  await expect(
    runOpenCommand({ file: '/usr/bin/open', args: ['-a', 'B', 'file:///a'], wait: true })
  ).rejects.toMatchObject({ code: 1 })
  expect(execFile).toHaveBeenCalledWith(
    '/usr/bin/open',
    ['-a', 'B', 'file:///a'],
    { cwd: '/var/empty', timeout: 10_000 },
    expect.any(Function)
  )
})
