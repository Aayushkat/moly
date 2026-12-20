import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  idlePullDue,
  pullIdleBranches,
  startIdlePull,
  type IdlePullFacts
} from '../../src/main/finish/idle-pull'
import type { LocalMergeDeps } from '../../src/main/finish/local-merge'
import { KeyedQueue } from '../../src/main/keyed-queue'
import { defaultState } from '../../src/main/store'
import { newOrchestrator } from '../../src/shared/orchestrator/state'
import type { AppState } from '../../src/shared/types'
import { fixtureGitEnv, runGit } from '../fixtures/git'
import { sessionOf, taskOf } from '../fixtures/session'

vi.mock('electron', () => ({ app: { getPath: () => '/tmp/moly' } }))

describe('idlePullDue', () => {
  const due: IdlePullFacts = {
    working: false,
    uncommitted: false,
    mergeOpen: false,
    folderTipInBranch: false
  }

  it('is due for an idle, clean branch that lacks the folder tip', () => {
    expect(idlePullDue(due)).toBe(true)
  })

  it.each(['working', 'uncommitted', 'mergeOpen', 'folderTipInBranch'] as const)(
    'is not due while %s',
    (fact) => {
      expect(idlePullDue({ ...due, [fact]: true })).toBe(false)
    }
  )
})

describe('pulling idle branches', () => {
  let root: string
  let repo: string
  let worktree: string
  let env: NodeJS.ProcessEnv
  let state: AppState
  let d: LocalMergeDeps
  let busy: boolean
  const report = vi.fn()

  async function commit(cwd: string, file: string, text: string): Promise<string> {
    await writeFile(join(cwd, file), text)
    await runGit(env, cwd, 'add', file)
    await runGit(env, cwd, 'commit', '-qm', `Write ${file}`)
    return runGit(env, cwd, 'rev-parse', 'HEAD')
  }
  const containsMain = (): Promise<boolean> =>
    runGit(env, repo, 'merge-base', '--is-ancestor', 'main', 'moly/t').then(
      () => true,
      () => false
    )
  const pull = (): Promise<void> => pullIdleBranches(d, report, () => false)

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'moly-idle-pull-'))
    repo = join(root, 'repo')
    worktree = join(root, 'worktree')
    env = fixtureGitEnv(root)
    await runGit(env, root, 'init', '-q', '-b', 'main', repo)
    await commit(repo, 'README.md', 'fixture\n')
    await runGit(env, repo, 'worktree', 'add', '-q', '-b', 'moly/t', worktree, 'main')
    await commit(worktree, 'work.txt', 'work\n')
    await commit(repo, 'folder.txt', 'folder\n')
    state = defaultState()
    state.projects.push({
      id: 'project',
      spaceId: state.spaces[0].id,
      repoPath: repo,
      name: 'repo',
      slug: 'repo',
      secrets: [],
      overrides: {}
    })
    state.tasks.push(taskOf('t', { branch: 'moly/t', worktreePath: worktree, baseRef: 'main' }))
    state.sessions.push(sessionOf('s', { taskId: 't', status: 'idle' }))
    busy = false
    vi.clearAllMocks()
    d = {
      store: {
        get: () => state,
        update: (fn) => {
          fn(state)
          return state
        }
      },
      sessions: {
        lockTask: vi.fn(() => {
          if (busy) throw new Error('busy')
          return {
            unlock: vi.fn(),
            stopAdapters: vi.fn(),
            removeSessions: vi.fn(),
            forget: vi.fn()
          }
        }),
        sendPrompt: vi.fn(),
        cancel: vi.fn(),
        transition: vi.fn(),
        transcriptSnapshot: vi.fn(() => []),
        notice: vi.fn()
      },
      orchestrators: { get: () => newOrchestrator('project', []) },
      handOver: vi.fn(async () => null),
      gitEnv: async () => env,
      report: vi.fn(),
      queue: new KeyedQueue()
    }
  })

  afterEach(async () => {
    vi.useRealTimers()
    await rm(root, { recursive: true, force: true })
  })

  it("takes the folder's newer commit into an idle, clean branch", async () => {
    await pull()
    expect(await containsMain()).toBe(true)
    expect(report).not.toHaveBeenCalled()
  })

  it('moves Not now and the last tried tip to the new branch tip', async () => {
    const old = await runGit(env, repo, 'rev-parse', 'moly/t')
    state.tasks[0].localMerge = { notNowAt: old, triedAt: old }
    await pull()
    const moved = await runGit(env, repo, 'rev-parse', 'moly/t')
    expect(moved).not.toBe(old)
    expect(state.tasks[0].localMerge).toEqual({ notNowAt: moved, triedAt: moved })
  })

  it('keeps Not now and the last tried tip that are at another tip', async () => {
    state.tasks[0].localMerge = { notNowAt: 'other', triedAt: 'other' }
    await pull()
    expect(state.tasks[0].localMerge).toEqual({ notNowAt: 'other', triedAt: 'other' })
  })

  it.each(['unsaved', 'detached', 'notOnTarget'] as const)(
    'moves a %s folder refusal to the new branch tip',
    async (kind) => {
      const old = await runGit(env, repo, 'rev-parse', 'moly/t')
      state.tasks[0].localMerge = { refused: { kind, files: ['a.txt'], tip: old } }
      await pull()
      const moved = await runGit(env, repo, 'rev-parse', 'moly/t')
      expect(state.tasks[0].localMerge?.refused).toEqual({ kind, files: ['a.txt'], tip: moved })
    }
  )

  it('leaves a clash alone, with the worktree as it was', async () => {
    await commit(repo, 'work.txt', 'folder version\n')
    const before = await runGit(env, repo, 'rev-parse', 'moly/t')
    await pull()
    expect(await runGit(env, repo, 'rev-parse', 'moly/t')).toBe(before)
    expect(await runGit(env, worktree, 'status', '--porcelain')).toBe('')
    expect(report).not.toHaveBeenCalled()
  })

  it('skips a task with unsaved changes', async () => {
    await writeFile(join(worktree, 'work.txt'), 'edited\n')
    await pull()
    expect(await containsMain()).toBe(false)
  })

  it('skips a task a session works in', async () => {
    state.sessions[0].status = 'running'
    await pull()
    expect(await containsMain()).toBe(false)
  })

  it('waits for the next hour when the task lock refuses', async () => {
    busy = true
    await pull()
    expect(await containsMain()).toBe(false)
    expect(report).not.toHaveBeenCalled()
  })

  it('skips a project that merges only by hand', async () => {
    state.projects[0].overrides.localMerge = 'manual'
    await pull()
    expect(await containsMain()).toBe(false)
  })

  it.each([
    ['an adopted task', { adopted: true }],
    ['the orchestrator’s home', { orchestratorHome: true }],
    ['a task a builder works on', { builderSessionId: 's' }]
  ] as const)('skips %s', async (_name, change) => {
    Object.assign(state.tasks[0], change)
    await pull()
    expect(await containsMain()).toBe(false)
  })

  it('skips a task given to the orchestrator', async () => {
    state.tasks[0].localMerge = { given: true }
    await pull()
    expect(await containsMain()).toBe(false)
  })

  it('reports a failure and goes on', async () => {
    d.gitEnv = async () => {
      throw new Error('no git')
    }
    await pull()
    expect(report).toHaveBeenCalledWith('no git')
  })

  it('starts no further task once stopped', async () => {
    const other = join(root, 'other')
    await runGit(env, repo, 'worktree', 'add', '-q', '-b', 'moly/u', other, 'main~1')
    state.tasks.push(taskOf('u', { branch: 'moly/u', worktreePath: other, baseRef: 'main' }))
    let calls = 0
    await pullIdleBranches(d, report, () => calls++ > 0)
    expect(await containsMain()).toBe(true)
    expect(
      await runGit(env, repo, 'merge-base', '--is-ancestor', 'main', 'moly/u').then(
        () => true,
        () => false
      )
    ).toBe(false)
  })

  it('skips a project with a remote', async () => {
    await runGit(env, repo, 'remote', 'add', 'origin', 'https://example.invalid/repo.git')
    await pull()
    expect(await containsMain()).toBe(false)
  })

  it('runs on the hourly timer until stopped', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
    const stop = startIdlePull(d, report)
    await vi.advanceTimersByTimeAsync(59 * 60_000)
    await d.queue.drain()
    expect(await containsMain()).toBe(false)
    await vi.advanceTimersByTimeAsync(60_000)
    await d.queue.drain()
    expect(await containsMain()).toBe(true)

    await commit(repo, 'later.txt', 'later\n')
    stop()
    await vi.advanceTimersByTimeAsync(2 * 60 * 60_000)
    await d.queue.drain()
    expect(await containsMain()).toBe(false)
    expect(vi.getTimerCount()).toBe(0)
  })
})
