import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { StateStore } from '../../../src/main/store'
import { WorkWatch } from '../../../src/main/work/work-watch'
import type { PendingAttention, Session, TurnEnd, WorkItem } from '../../../src/shared/types'
import { fixtureGitEnv, runGit } from '../../fixtures/git'
import { sessionOf, taskOf } from '../../fixtures/session'

let root: string
let repo: string
let store: StateStore
let watch: WorkWatch
let continuing: boolean
let attention: Omit<PendingAttention, 'switchOffers'>
const enqueue = vi.fn(async () => ({ queued: true }))
const itemStuck = vi.fn(async () => undefined)
const gitEnv = (): NodeJS.ProcessEnv => fixtureGitEnv(root)

function checking(patch: Partial<WorkItem> = {}): WorkItem {
  return {
    id: 'W1',
    title: 'Add a dark theme',
    state: 'checking',
    steps: [
      { skill: 'review', status: 'passed', findings: 0 },
      { skill: 'audit', status: 'waiting', findings: 0 }
    ],
    fixes: 'none',
    counts: { found: 0, outside: 0, applied: 0, rejected: 0 },
    nudges: 0,
    ...patch
  }
}

function setItems(items: WorkItem[], patch: Partial<Session> = {}): void {
  store.update((state) => {
    const unchecked = state.sessions[0].work?.unchecked ?? []
    Object.assign(state.sessions[0], { work: { chain: 's', items, unchecked }, ...patch })
  })
}

const session = (): Session => store.get().sessions[0]
const end = (patch: Partial<TurnEnd> = {}): Promise<void> =>
  watch.turnEnded({
    sessionId: 's',
    started: true,
    origins: ['user'],
    stopReason: 'end_turn',
    error: null,
    finalMessage: 'Reviewed the change.',
    ...patch
  })

async function commit(file: string): Promise<void> {
  await mkdir(join(repo, file, '..'), { recursive: true })
  await writeFile(join(repo, file), file)
  await runGit(gitEnv(), repo, 'add', '-A')
  await runGit(gitEnv(), repo, 'commit', '-q', '-m', file)
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'moly-work-watch-'))
  repo = join(root, 'repo')
  await mkdir(repo)
  await runGit(gitEnv(), repo, 'init', '-q', '-b', 'main')
  await commit('README.md')
  store = new StateStore(join(root, 'state.json'))
  store.update((state) => {
    state.tasks = [taskOf('task', { worktreePath: repo })]
    state.sessions = [
      sessionOf('s', { taskId: 'task', skillFlow: { name: 'Build', skills: ['review', 'audit'] } })
    ]
  })
  continuing = false
  attention = {
    quickReplies: {},
    spaceSwitchOffers: {},
    requests: [],
    errors: {},
    steering: {},
    runningPolicies: {}
  }
  enqueue.mockClear()
  itemStuck.mockClear()
  watch = new WorkWatch({
    store,
    sessions: { enqueue, getPendingAttention: () => attention },
    gitEnv: async () => gitEnv(),
    continuing: () => continuing,
    itemStuck
  })
})
afterEach(async () => {
  await store.flush().catch(() => undefined)
  await rm(root, { recursive: true, force: true })
})

describe('nudges', () => {
  it('queue one prompt naming the steps left when a turn ends cleanly', async () => {
    setItems([checking()])
    await end()
    expect(enqueue).toHaveBeenCalledExactlyOnceWith('s', {
      origin: 'message',
      text: 'Add a dark theme: steps left: audit.',
      startsTurn: true
    })
    expect(session().work?.items[0].nudges).toBe(1)
  })

  it.each<[string, () => Promise<void>]>([
    ['an error', () => end({ stopReason: 'end_turn', error: new Error('boom') })],
    ['a cancelled turn', () => end({ stopReason: 'cancelled' })],
    ['a turn retried after a cut connection', () => end({ retrying: true })],
    ['a turn that never started', () => end({ started: false })],
    ['a plain-text question', () => end({ finalMessage: 'Should I also update the docs?' })],
    [
      'a queued prompt',
      () => {
        store.update((state) => {
          state.pendingPrompts.push({
            id: 'p',
            sessionId: 's',
            text: 'next',
            images: [],
            fromSessionId: null,
            startsTurn: true,
            origin: 'user',
            status: 'queued',
            createdAt: ''
          })
        })
        return end()
      }
    ],
    [
      'a permission waiting on the user',
      () => {
        attention.requests = [
          {
            type: 'permission-request',
            askedAt: '2026-01-01T00:00:00.000Z',
            sessionId: 's',
            requestId: 'r',
            toolKind: null,
            title: 'Edit',
            acpSessionId: 'a',
            options: []
          }
        ]
        return end()
      }
    ],
    [
      'a question form waiting on the user',
      () => {
        attention.quickReplies = {
          s: {
            kind: 'native',
            id: 'q',
            question: 'Which?',
            replies: [],
            loading: false,
            multiple: false,
            secret: false
          }
        }
        return end()
      }
    ],
    [
      'an operator wait',
      () => {
        setItems([checking()], { operatorWait: { count: 1, signalled: false } })
        return end()
      }
    ],
    [
      'an account switch carrying the session on',
      () => {
        continuing = true
        return end()
      }
    ]
  ])('are held back after %s', async (_, run) => {
    setItems([checking()])
    await run()
    expect(enqueue).not.toHaveBeenCalled()
    expect(session().work?.items[0].nudges).toBe(0)
  })

  it('stop after three nudges without progress and mark the item stuck', async () => {
    setItems([checking()])
    for (let turn = 0; turn < 5; turn++) await end()
    expect(enqueue).toHaveBeenCalledTimes(3)
    expect(session().work?.items[0]).toMatchObject({ state: 'stuck', nudges: 3 })
    expect(itemStuck).toHaveBeenCalledExactlyOnceWith('s')
  })

  it('leave sessions without a skill flow alone', async () => {
    setItems([checking()], { skillFlow: undefined })
    await end()
    expect(enqueue).not.toHaveBeenCalled()
  })
})

describe('unchecked changes', () => {
  const edit = (path: string, toolCallId = path): void => {
    watch.toolCall('s', {
      sessionUpdate: 'tool_call',
      toolCallId,
      title: 'Edit',
      kind: 'edit',
      locations: [{ path }]
    })
    watch.toolCall('s', { sessionUpdate: 'tool_call_update', toolCallId, status: 'completed' })
  }

  it('come from file-edit tool calls made while no work item is open', () => {
    edit(join(repo, 'src/a.ts'))
    edit(join(repo, '.git/config'))
    edit(join(repo, 'package-lock.json'))
    edit('/elsewhere/b.ts')
    setItems([checking()])
    expect(session().work?.unchecked).toEqual(['src/a.ts'])
    edit(join(repo, 'src/in-item.ts'))
    setItems([checking({ state: 'done' })])
    edit(join(repo, 'src/after.ts'))
    expect(session().work?.unchecked).toEqual(['src/a.ts', 'src/after.ts'])
  })

  it('come from new commits in turns where no work item was open or touched', async () => {
    setItems([checking({ state: 'done' })])
    await watch.turnStarted('s')
    await commit('src/loose.ts')
    await commit('yarn.lock')
    await end()
    expect(session().work?.unchecked).toEqual(['src/loose.ts'])

    await watch.turnStarted('s')
    setItems([...(session().work?.items ?? []), checking({ id: 'W2', state: 'building' })])
    await commit('src/checked.ts')
    await end()
    expect(session().work?.unchecked).toEqual(['src/loose.ts'])
  })

  it('pick up commits in the next turn even without a turn start', async () => {
    setItems([])
    await end()
    await commit('src/autonomous.ts')
    await end()
    expect(session().work?.unchecked).toEqual(['src/autonomous.ts'])
  })
})

describe('landed branches', () => {
  const baseCommit = async (): Promise<string> => {
    const env = gitEnv()
    const base = (await runGit(env, repo, 'rev-parse', 'HEAD')).trim()
    store.update((state) => {
      state.tasks[0].baseCommit = base
    })
    await runGit(env, repo, 'checkout', '-q', '-b', 'moly/task')
    return base
  }

  it('are noted at turn end when the branch tip is reachable from the base ref', async () => {
    await baseCommit()
    setItems([checking()])
    await watch.turnStarted('s')
    await commit('src/a.ts')
    await runGit(gitEnv(), repo, 'branch', '-f', 'main', 'moly/task')
    await end()
    expect(session().work?.landed).toBe(true)
  })

  it('are not claimed for a branch with no commits of its own, or commits the base lacks', async () => {
    await baseCommit()
    setItems([checking()])
    await end()
    expect(session().work).not.toHaveProperty('landed')
    await commit('src/a.ts')
    await end()
    expect(session().work).not.toHaveProperty('landed')
  })

  it('are forgotten when the base ref no longer holds the tip', async () => {
    const base = await baseCommit()
    setItems([checking()])
    await commit('src/a.ts')
    await runGit(gitEnv(), repo, 'branch', '-f', 'main', 'moly/task')
    await end()
    await runGit(gitEnv(), repo, 'branch', '-f', 'main', base)
    await end()
    expect(session().work).not.toHaveProperty('landed')
  })
})
