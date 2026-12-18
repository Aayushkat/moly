import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  askSessionToFix,
  giveLocalMergeToOrchestrator,
  handToOrchestrator,
  hideLocalMerge,
  localMergeAtTurnEnd,
  localMergeAtTurnStart,
  mergeIntoLocal,
  notNowLocalMerge,
  openProjectFolder,
  readLocalMerge,
  saveLocalMergePatch,
  undoLocalMerge,
  type LocalMergeDeps
} from '../../src/main/finish/local-merge'
import { KeyedQueue } from '../../src/main/keyed-queue'
import { defaultState, parseState } from '../../src/main/store'
import { byId } from '../../src/shared/by-id'
import { newOrchestrator } from '../../src/shared/orchestrator/state'
import type { AppState, Session, TurnEnd } from '../../src/shared/types'
import { t, tEnglish } from '../../src/renderer/src/strings/t'
import { fixtureGitEnv, runGit } from '../fixtures/git'
import { sessionOf, taskOf } from '../fixtures/session'

vi.mock('electron', () => ({ app: { getPath: () => '/tmp/moly' } }))

let root: string
let repo: string
let worktree: string
let env: NodeJS.ProcessEnv
let state: AppState
let d: LocalMergeDeps
let locked = false
const unlock = vi.fn(() => {
  locked = false
})
const sendPrompt = vi.fn<LocalMergeDeps['sessions']['sendPrompt']>()
const handOver = vi.fn<LocalMergeDeps['handOver']>(async () => null)

async function commit(cwd: string, file: string, text: string): Promise<string> {
  await writeFile(join(cwd, file), text)
  await runGit(env, cwd, 'add', file)
  await runGit(env, cwd, 'commit', '-qm', `Write ${file}`)
  return runGit(env, cwd, 'rev-parse', 'HEAD')
}

const head = (): Promise<string> => runGit(env, repo, 'rev-parse', 'main')
const bar = (): ReturnType<typeof readLocalMerge> => readLocalMerge(d, 's')

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'moly-session-merge-'))
  repo = join(root, 'repo')
  worktree = join(root, 'worktree')
  env = fixtureGitEnv(root)
  await runGit(env, root, 'init', '-q', '-b', 'main', repo)
  await commit(repo, 'README.md', 'fixture\n')
  await runGit(env, repo, 'worktree', 'add', '-q', '-b', 'moly/t', worktree, 'main')
  state = defaultState()
  state.projects.push({
    id: 'project',
    spaceId: state.spaces[0].id,
    repoPath: repo,
    name: 'repo',
    slug: 'repo',
    overrides: {}
  })
  state.tasks.push(taskOf('t', { branch: 'moly/t', worktreePath: worktree, baseRef: 'main' }))
  state.sessions.push(sessionOf('s', { taskId: 't' }))
  vi.clearAllMocks()
  locked = false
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
        if (locked) throw new Error(t('localMerge.locked'))
        locked = true
        return { unlock, stopAdapters: vi.fn(), removeSessions: vi.fn(), forget: vi.fn() }
      }),
      sendPrompt,
      // The step that ran the turn end handlers saves the session's status before the next one.
      transition: async (_sessionId, step) => {
        state.sessions[0].status = 'idle'
        return step()
      }
    },
    orchestrators: { get: () => newOrchestrator('project', []) },
    handOver,
    gitEnv: async () => env,
    report: (message) => {
      throw new Error(`unexpected report: ${message}`)
    },
    queue: new KeyedQueue()
  }
})

afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

describe('a session with a commit the local folder lacks', () => {
  beforeEach(async () => {
    await commit(worktree, 'hello.txt', 'hello\n')
  })

  it('asks, merges into the default branch and keeps the worktree', async () => {
    expect(await bar()).toEqual({ kind: 'ask', ahead: 1, orchestrator: false })
    const before = await head()
    await mergeIntoLocal(d, 's', false)
    expect(await readFile(join(repo, 'hello.txt'), 'utf8')).toBe('hello\n')
    expect(await runGit(env, repo, 'rev-parse', 'main^1')).toBe(before)
    expect(await runGit(env, worktree, 'status', '--porcelain')).toBe('')
    expect(await bar()).toEqual({ kind: 'merged' })
    expect(state.tasks[0].localMerge?.merge?.sessionId).toBe('s')
    expect(state.projects[0].overrides.localMerge).toBeUndefined()
  })

  it('stores Hide for this merge across sessions and restarts, then shows a later merge', async () => {
    await mergeIntoLocal(d, 's', false)
    const merge = state.tasks[0].localMerge?.merge
    await hideLocalMerge(d, 't')
    expect(state.tasks[0].localMerge?.merge).toEqual({ ...merge, hidden: true })
    const restored = parseState(JSON.stringify(state))
    expect(restored).not.toBeNull()
    if (!restored) throw new Error('State did not restore')
    state = restored
    state.sessions.push(sessionOf('other', { taskId: 't' }))
    expect(await bar()).toEqual({ kind: 'none' })
    expect(await readLocalMerge(d, 'other')).toEqual({ kind: 'none' })
    await commit(worktree, 'more.txt', 'more\n')
    await mergeIntoLocal(d, 's', false)
    expect(state.tasks[0].localMerge?.merge?.hidden).toBeUndefined()
    expect(await bar()).toEqual({ kind: 'merged' })
  })

  it('queues Hide behind a merge of the same task', async () => {
    const merging = mergeIntoLocal(d, 's', false)
    const hiding = hideLocalMerge(d, 't')
    await Promise.all([merging, hiding])
    expect(state.tasks[0].localMerge?.merge?.hidden).toBe(true)
    expect(await bar()).toEqual({ kind: 'none' })
  })

  it('does nothing when there is no merge or it is already hidden', async () => {
    const update = vi.spyOn(d.store, 'update')
    await hideLocalMerge(d, 't')
    expect(update).not.toHaveBeenCalled()
    expect(state.tasks[0].localMerge).toBeUndefined()
    await mergeIntoLocal(d, 's', false)
    await hideLocalMerge(d, 't')
    update.mockClear()
    await hideLocalMerge(d, 't')
    expect(update).not.toHaveBeenCalled()
  })

  it('sets the project to merge on its own with Always merge', async () => {
    await mergeIntoLocal(d, 's', true)
    expect(state.projects[0].overrides.localMerge).toBe('merge')
  })

  it('takes the merge out with Undo and keeps the commits the session made since', async () => {
    const before = await head()
    await mergeIntoLocal(d, 's', false)
    const newer = await commit(worktree, 'more.txt', 'more\n')
    await undoLocalMerge(d, 't')
    expect(await head()).toBe(before)
    expect(await runGit(env, repo, 'ls-files')).toBe('README.md')
    expect(await runGit(env, repo, 'rev-parse', 'moly/t')).toBe(newer)
    expect(await bar()).toEqual({ kind: 'ask', ahead: 2, orchestrator: false })
  })

  it('refuses with the local folder in its words when it is on another branch', async () => {
    await runGit(env, repo, 'switch', '-q', '-c', 'other')
    await expect(mergeIntoLocal(d, 's', false)).rejects.toThrow(
      t('localMerge.refused.notOnTarget', { current: 'other', target: 'main' })
    )
  })

  it('refuses Undo once the default branch has moved on, with nothing changed', async () => {
    await mergeIntoLocal(d, 's', false)
    const moved = await commit(repo, 'later.txt', 'later\n')
    await expect(undoLocalMerge(d, 't')).rejects.toThrow(
      t('localMerge.undo.moved', { target: 'main' })
    )
    expect(await head()).toBe(moved)
  })

  it('lists unsaved files and changes nothing when the folder has them', async () => {
    await writeFile(join(repo, 'README.md'), 'edited\n')
    const before = await head()
    await mergeIntoLocal(d, 's', false)
    expect(await head()).toBe(before)
    expect(await readFile(join(repo, 'README.md'), 'utf8')).toBe('edited\n')
    expect(await bar()).toEqual({ kind: 'unsaved', files: ['README.md'] })
    await runGit(env, repo, 'checkout', '--', 'README.md')
    expect(await bar()).toEqual({ kind: 'ask', ahead: 1, orchestrator: false })
  })

  it('does not count files outside git as unsaved', async () => {
    await writeFile(join(repo, 'notes.txt'), 'mine\n')
    await mergeIntoLocal(d, 's', false)
    expect(await bar()).toEqual({ kind: 'merged' })
    expect(await readFile(join(repo, 'notes.txt'), 'utf8')).toBe('mine\n')
  })

  it('says so plainly when a file outside git is in the way, with nothing changed', async () => {
    await writeFile(join(repo, 'hello.txt'), 'mine\n')
    const before = await head()
    await expect(mergeIntoLocal(d, 's', false)).rejects.toThrow(
      t('localMerge.refused.untrackedDiffer', { branch: 'moly/t', paths: 'hello.txt' })
    )
    expect(await head()).toBe(before)
    expect(await readFile(join(repo, 'hello.txt'), 'utf8')).toBe('mine\n')
  })

  it('names the clashing files and leaves the folder as it was', async () => {
    const newer = await commit(repo, 'hello.txt', 'other\n')
    await mergeIntoLocal(d, 's', false)
    expect(await head()).toBe(newer)
    expect(await runGit(env, repo, 'status', '--porcelain')).toBe('')
    expect(await bar()).toEqual({ kind: 'clash', files: ['hello.txt'], orchestrator: false })
    await askSessionToFix(d, 's')
    expect(unlock).toHaveBeenCalledOnce()
    expect(sendPrompt).toHaveBeenCalledWith(
      's',
      tEnglish('localMerge.agent.fixClash', { target: 'main' })
    )
  })

  it('saves a patch of the branch that git apply takes whatever the diff config, and nothing on cancel', async () => {
    await runGit(env, repo, 'config', 'diff.noprefix', 'true')
    const path = join(root, 'work.patch')
    const choosePath = vi.fn(async () => path)
    await saveLocalMergePatch(d, 't', choosePath)
    expect(choosePath).toHaveBeenCalledWith('moly-t.patch')
    await runGit(env, repo, 'apply', path)
    expect(await readFile(join(repo, 'hello.txt'), 'utf8')).toBe('hello\n')
    await rm(path)
    await saveLocalMergePatch(d, 't', async () => null)
    await expect(readFile(path)).rejects.toThrow()
  })

  it('hides the question after Not now until the session commits again', async () => {
    await notNowLocalMerge(d, 't')
    expect(await bar()).toEqual({ kind: 'none' })
    await commit(worktree, 'more.txt', 'more\n')
    expect(await bar()).toEqual({ kind: 'ask', ahead: 2, orchestrator: false })
  })

  it('hands the whole branch to the orchestrator and remembers it was given', async () => {
    await giveLocalMergeToOrchestrator(d, 's', 'branch')
    expect(handOver).toHaveBeenCalledWith('s', 'branch', true)
    expect(state.tasks[0].localMerge).toEqual({ given: true })
  })

  it.each([
    ['the bar', () => giveLocalMergeToOrchestrator(d, 's', 'session')],
    ['the menu', () => handToOrchestrator(d, 's', 'session', false)]
  ])(
    'hands only the session over from %s, and asks again once the branch moves on',
    async (_from, give) => {
      handOver.mockImplementationOnce(() => runGit(env, worktree, 'rev-parse', 'HEAD'))
      await give()
      expect(handOver).toHaveBeenCalledOnce()
      expect(await bar()).toEqual({ kind: 'none' })
      await commit(worktree, 'more.txt', 'more\n')
      expect(await bar()).toEqual({ kind: 'ask', ahead: 2, orchestrator: false })
    }
  )

  it('offers nothing in a project with a remote', async () => {
    await runGit(env, repo, 'remote', 'add', 'origin', 'https://example.invalid/repo.git')
    expect(await bar()).toEqual({ kind: 'none' })
    await expect(mergeIntoLocal(d, 's', false)).rejects.toThrow(t('localMerge.notOffered'))
  })
})

describe('a clean turn end', () => {
  const turnEnd = (o: Partial<TurnEnd> = {}): Promise<void> =>
    localMergeAtTurnEnd(d, {
      started: true,
      retrying: false,
      sessionId: 's',
      origins: ['user'],
      stopReason: 'end_turn',
      error: null,
      finalMessage: '',
      ...o
    })

  beforeEach(async () => {
    await commit(worktree, 'hello.txt', 'hello\n')
    // The turn end handlers run before the session's status leaves running.
    state.sessions[0].status = 'running'
  })

  it('asks and changes nothing on Ask me', async () => {
    state.projects[0].overrides.localMerge = 'ask'
    const before = await head()
    await turnEnd()
    expect(await head()).toBe(before)
    expect(await bar()).toEqual({ kind: 'ask', ahead: 1, orchestrator: false })
  })

  it('merges by default, also on Give to the orchestrator in a project without one', async () => {
    await turnEnd()
    expect(await bar()).toEqual({ kind: 'merged' })
    await undoLocalMerge(d, 't')
    await commit(worktree, 'more.txt', 'more\n')
    state.projects[0].overrides.localMerge = 'orchestrator'
    await turnEnd()
    expect(handOver).not.toHaveBeenCalled()
    expect(await bar()).toEqual({ kind: 'merged' })
  })

  it('leaves work the folder already holds, committed or not, and says so', async () => {
    await writeFile(join(repo, 'hello.txt'), 'hello\n')
    const before = await head()
    await turnEnd()
    expect(await head()).toBe(before)
    expect(await bar()).toEqual({ kind: 'in-folder' })
    await runGit(env, repo, 'add', 'hello.txt')
    await runGit(env, repo, 'commit', '-qm', 'Apply the patch by hand')
    expect(await bar()).toEqual({ kind: 'in-folder' })
  })

  describe('on Merge on its own', () => {
    beforeEach(() => {
      state.projects[0].overrides.localMerge = 'merge'
    })

    it('merges without the question and shows only the merged bar', async () => {
      await turnEnd()
      expect(await readFile(join(repo, 'hello.txt'), 'utf8')).toBe('hello\n')
      expect(await bar()).toEqual({ kind: 'merged' })
      expect(state.tasks[0].localMerge?.merge?.sessionId).toBe('s')
      state.sessions.push(sessionOf('other', { taskId: 't' }))
      expect(await readLocalMerge(d, 'other')).toEqual({ kind: 'none' })
    })

    it('does nothing at a turn that did not end cleanly', async () => {
      const before = await head()
      await turnEnd({ stopReason: 'cancelled' })
      await turnEnd({ error: new Error('cut'), stopReason: 'error' })
      expect(await head()).toBe(before)
    })

    it.each<[string, Partial<Session>]>([
      ['planner', { planner: true }],
      ['checker', { checker: { chain: 'c', item: 'W1', step: 'alpha', reminders: 0 } }]
    ])("queues no step behind a %s's turn end", async (_role, role) => {
      Object.assign(state.sessions[0], role)
      const transition = vi.spyOn(d.sessions, 'transition')
      const before = await head()
      await turnEnd()
      expect(transition).not.toHaveBeenCalled()
      expect(await head()).toBe(before)
    })

    it('does nothing, quietly, for a session removed or a task locked meanwhile', async () => {
      d.sessions.transition = async () => {
        throw new Error(t('localMerge.locked'))
      }
      const before = await head()
      await turnEnd()
      expect(await head()).toBe(before)
    })

    it('does nothing, quietly, for a session removed while its turn end waits', async () => {
      d.sessions.transition = async (sessionId, step) => {
        byId(state.sessions, sessionId, 'session')
        return step()
      }
      const underWay = Promise.withResolvers<void>()
      const merging = d.queue.run('t', () => underWay.promise)
      const before = await head()
      const ended = turnEnd()
      state.sessions = []
      underWay.resolve()
      await Promise.all([merging, ended])
      expect(await head()).toBe(before)
    })

    it('does nothing, quietly, when a turn starts before the merge takes the task', async () => {
      locked = true
      const before = await head()
      await turnEnd()
      expect(await head()).toBe(before)
    })

    it('leaves the merge to another session of the task that is still working', async () => {
      state.sessions.push(sessionOf('s2', { taskId: 't', status: 'running' }))
      const before = await head()
      await turnEnd()
      expect(await head()).toBe(before)
    })

    it('shows the unsaved bar and leaves a folder with unsaved changes as it was', async () => {
      await writeFile(join(repo, 'README.md'), 'edited\n')
      const before = await head()
      await turnEnd()
      expect(await head()).toBe(before)
      expect(await readFile(join(repo, 'README.md'), 'utf8')).toBe('edited\n')
      expect(await bar()).toEqual({ kind: 'unsaved', files: ['README.md'] })
      await runGit(env, repo, 'checkout', '--', 'README.md')
      expect(await bar()).toEqual({ kind: 'ask', ahead: 1, orchestrator: false })
    })

    it('shows the clash bar when the work clashes with newer changes in the folder', async () => {
      const newer = await commit(repo, 'hello.txt', 'other\n')
      await turnEnd()
      expect(await head()).toBe(newer)
      expect(await bar()).toEqual({ kind: 'clash', files: ['hello.txt'], orchestrator: false })
    })

    it('asks after Undo and does not merge again until the session commits again', async () => {
      await turnEnd()
      await undoLocalMerge(d, 't')
      const before = await head()
      await turnEnd()
      expect(await head()).toBe(before)
      expect(await bar()).toEqual({ kind: 'ask', ahead: 1, orchestrator: false })
      await commit(worktree, 'more.txt', 'more\n')
      await turnEnd()
      expect(await bar()).toEqual({ kind: 'merged' })
    })

    it('waits for a merge or an Undo of the same task under way', async () => {
      const transition = vi.spyOn(d.sessions, 'transition')
      const underWay = Promise.withResolvers<void>()
      const merging = d.queue.run('t', () => underWay.promise)
      const ended = turnEnd()
      await Promise.resolve()
      expect(transition).not.toHaveBeenCalled()
      underWay.resolve()
      await Promise.all([merging, ended])
      expect(await bar()).toEqual({ kind: 'merged' })
    })
  })

  describe('on Give to the orchestrator', () => {
    beforeEach(() => {
      state.tasks.push(taskOf('home', { orchestratorHome: true }))
      state.projects[0].overrides.localMerge = 'orchestrator'
    })

    it('hands the task over without the question, once', async () => {
      const before = await head()
      await turnEnd()
      expect(handOver).toHaveBeenCalledExactlyOnceWith('s', 'branch', true)
      expect(await head()).toBe(before)
      await commit(worktree, 'more.txt', 'more\n')
      state.sessions[0].status = 'running'
      await turnEnd()
      expect(handOver).toHaveBeenCalledOnce()
    })

    it('reports a failed hand-over once and asks instead', async () => {
      const reported = vi.fn()
      d.report = reported
      handOver.mockRejectedValueOnce(new Error('no room'))
      await turnEnd()
      state.sessions[0].status = 'running'
      await turnEnd()
      expect(reported).toHaveBeenCalledExactlyOnceWith('no room')
      expect(await bar()).toEqual({ kind: 'ask', ahead: 1, orchestrator: true })
    })
  })
})

describe('Open folder', () => {
  it('opens the project folder and names the project when it cannot', async () => {
    const openPath = vi.fn(async () => '')
    await openProjectFolder({ store: d.store, openPath }, 'project')
    expect(openPath).toHaveBeenCalledWith(repo)
    openPath.mockResolvedValueOnce('No application knows how to open it')
    await expect(openProjectFolder({ store: d.store, openPath }, 'project')).rejects.toThrow(
      t('localMerge.openFailed', { project: 'repo' })
    )
  })
})

it('saves a hidden merge only when its owner starts another turn', () => {
  const update = vi.spyOn(d.store, 'update')
  localMergeAtTurnStart(d, 'missing')
  localMergeAtTurnStart(d, 's')
  state.tasks[0].localMerge = { merge: { before: 'a', commit: 'b', tip: 'c', sessionId: 's' } }
  state.sessions.push(sessionOf('other', { taskId: 't' }))
  localMergeAtTurnStart(d, 'other')
  expect(update).not.toHaveBeenCalled()
  localMergeAtTurnStart(d, 's')
  expect(state.tasks[0].localMerge.merge?.hidden).toBe(true)
  expect(update).toHaveBeenCalledTimes(1)
  localMergeAtTurnStart(d, 's')
  expect(update).toHaveBeenCalledTimes(1)
})
