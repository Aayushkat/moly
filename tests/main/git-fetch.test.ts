import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { afterEach, expect, it, vi } from 'vitest'
import { terminateProcessGroup } from '../../src/main/agents/process-group'
import { createTaskWorktree, detectBaseRef } from '../../src/main/git'
import { t } from '../../src/renderer/src/strings/t'

const mocks = vi.hoisted(() => ({ exec: vi.fn(), spawn: vi.fn() }))
vi.mock('node:child_process', () => ({
  execFile: Object.assign(vi.fn(), { [Symbol.for('nodejs.util.promisify.custom')]: mocks.exec }),
  spawn: mocks.spawn
}))
vi.mock('../../src/main/agents/process-group', async (original) => ({
  ...(await original<typeof import('../../src/main/agents/process-group')>()),
  terminateProcessGroup: vi.fn().mockResolvedValue(undefined)
}))
vi.mock('node:fs', async (importOriginal) => ({
  ...(await importOriginal<typeof import('node:fs')>()),
  statSync: () => ({ isDirectory: () => true })
}))

afterEach(() => {
  vi.useRealTimers()
  vi.resetAllMocks()
})

it('stops the whole fetch and falls back to the local base when origin does not answer within 30 seconds', async () => {
  vi.useFakeTimers()
  mocks.spawn.mockImplementation(() =>
    Object.assign(new EventEmitter(), { pid: 4242, stderr: new PassThrough() })
  )
  mocks.exec.mockImplementation((_command: string, args: string[]) => {
    if (args[0] === 'remote') return Promise.resolve({ stdout: 'origin\n' })
    return Promise.resolve({ stdout: args.includes('refs/heads/') ? 'main\n' : '' })
  })
  const completed = vi.fn()
  void detectBaseRef('/repo', {}).then(completed)
  await vi.advanceTimersByTimeAsync(30_000)
  expect(mocks.spawn).toHaveBeenCalledWith(
    'git',
    ['fetch', 'origin'],
    expect.objectContaining({ detached: true })
  )
  expect(terminateProcessGroup).toHaveBeenCalledWith(4242)
  expect(completed).toHaveBeenCalledWith({
    baseRef: 'refs/heads/main',
    fetched: false,
    notice: t('errors.gitFetchFailed', {
      remote: 'origin',
      reason: t('errors.gitFetchTimeout', { remote: 'origin', seconds: 30 })
    })
  })
})

it.each([false, true])(
  'waits for group termination before fallback (kill fails=%s)',
  async (fails) => {
    vi.useFakeTimers()
    const child = Object.assign(new EventEmitter(), { pid: 4242, stderr: new PassThrough() })
    mocks.spawn.mockReturnValue(child)
    mocks.exec.mockImplementation((_command: string, args: string[]) =>
      Promise.resolve({
        stdout: args[0] === 'remote' ? 'origin\n' : args.includes('refs/heads/') ? 'main\n' : ''
      })
    )
    const killed = Promise.withResolvers<void>()
    vi.mocked(terminateProcessGroup).mockReturnValueOnce(killed.promise)
    const result = detectBaseRef('/repo', {})
    await vi.advanceTimersByTimeAsync(30_000)
    child.emit('close', 0)
    expect(mocks.exec).toHaveBeenCalledTimes(1)
    if (fails) killed.reject(new Error('group still alive'))
    else killed.resolve()
    expect((await result).notice).toBe(
      t('errors.gitFetchFailed', {
        remote: 'origin',
        reason: t(fails ? 'errors.gitFetchStopFailed' : 'errors.gitFetchTimeout', {
          remote: 'origin',
          seconds: 30
        })
      })
    )
  }
)

it('retains only the bounded tail of fetch stderr', async () => {
  const child = Object.assign(new EventEmitter(), { pid: 4242, stderr: new PassThrough() })
  mocks.spawn.mockReturnValue(child)
  mocks.exec.mockImplementation((_command: string, args: string[]) =>
    Promise.resolve({
      stdout: args[0] === 'remote' ? 'origin\n' : args.includes('refs/heads/') ? 'main\n' : ''
    })
  )
  const result = detectBaseRef('/repo', {})
  await vi.waitFor(() => expect(mocks.spawn).toHaveBeenCalled())
  child.stderr.write('fatal: obsolete\n' + 'x'.repeat(100_000) + '\nfatal: latest\n')
  child.emit('close', 1)
  expect((await result).notice).toContain('fatal: latest')
})

it('bounds the folder branch upstream fetch and keeps its local commit on timeout', async () => {
  vi.mocked(terminateProcessGroup).mockResolvedValueOnce(undefined)
  vi.useFakeTimers()
  mocks.spawn.mockReturnValue(
    Object.assign(new EventEmitter(), { pid: 4242, stderr: new PassThrough() })
  )
  const commit = 'a'.repeat(40)
  mocks.exec.mockImplementation((_command: string, args: string[]) => {
    let stdout = ''
    if (args.includes('--symbolic-full-name')) stdout = 'refs/heads/topic'
    else if (args.includes('--format=%(upstream:remotename)\t%(upstream)'))
      stdout = 'team\trefs/remotes/team/topic'
    else if (args[0] === 'rev-parse') stdout = commit
    return Promise.resolve({ stdout })
  })
  const result = createTaskWorktree({
    repoPath: '/repo',
    root: '/unused',
    spaceSlug: 's',
    projectSlug: 'p',
    title: 'Task',
    env: {}
  })
  await vi.advanceTimersByTimeAsync(30_000)
  expect(mocks.spawn).toHaveBeenCalledWith(
    'git',
    ['fetch', 'team'],
    expect.objectContaining({ detached: true })
  )
  expect(terminateProcessGroup).toHaveBeenCalledWith(4242)
  expect(await result).toMatchObject({
    baseRef: 'refs/heads/topic',
    baseCommit: commit,
    notice: t('errors.gitFetchFailed', {
      remote: 'team',
      reason: t('errors.gitFetchTimeout', { remote: 'team', seconds: 30 })
    })
  })
})
