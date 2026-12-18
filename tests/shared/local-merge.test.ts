import { describe, expect, it } from 'vitest'
import { defaultState, parseState } from '../../src/main/store'
import {
  endedCleanly,
  hideLocalMergeOnTurnStart,
  localMergeBar,
  offersLocalMerge,
  queuePlace,
  turnEndAction,
  type LocalMergeFacts
} from '../../src/shared/local-merge'
import { reduceOrchestrator } from '../../src/shared/orchestrator/reducer'
import { newOrchestrator, type OrchestratorEvent } from '../../src/shared/orchestrator/state'
import type { AppState, Session, Task, TurnEnd } from '../../src/shared/types'
import { TASK_PLAN } from '../fixtures/orchestrator'
import { sessionOf, taskOf } from '../fixtures/session'

const facts: LocalMergeFacts = {
  tip: 'tip-1',
  ahead: 2,
  inFolder: false,
  targetTip: 'main-1',
  mainDirty: true,
  orchestrator: true,
  queuePlace: null
}

describe('localMergeBar', () => {
  it('asks on Ask me while the branch has commits the default branch lacks', () => {
    expect(localMergeBar('s', 'ask', facts)).toEqual({ kind: 'ask', ahead: 2, orchestrator: true })
    expect(localMergeBar('s', 'ask', { ...facts, orchestrator: false })).toEqual({
      kind: 'ask',
      ahead: 2,
      orchestrator: false
    })
    expect(localMergeBar('s', 'ask', { ...facts, ahead: 0 })).toEqual({ kind: 'none' })
  })

  it('asks about work not in the folder on every choice but Manual', () => {
    for (const policy of ['merge', 'orchestrator'] as const)
      expect(localMergeBar('s', policy, facts).kind).toBe('ask')
    expect(localMergeBar('s', 'manual', facts)).toEqual({ kind: 'none' })
  })

  it('says the work is in the folder already instead of asking or refusing', () => {
    const inFolder = { ...facts, inFolder: true }
    const refused = { kind: 'clash' as const, files: ['a.txt'], tip: 'tip-1' }
    expect(localMergeBar('s', 'ask', inFolder)).toEqual({ kind: 'in-folder' })
    expect(localMergeBar('s', 'merge', inFolder, { refused })).toEqual({ kind: 'in-folder' })
    expect(localMergeBar('s', 'manual', inFolder)).toEqual({ kind: 'none' })
  })

  it('hides the question after Not now until the branch moves on', () => {
    expect(localMergeBar('s', 'ask', facts, { notNowAt: 'tip-1' })).toEqual({ kind: 'none' })
    expect(localMergeBar('s', 'ask', { ...facts, tip: 'tip-2' }, { notNowAt: 'tip-1' }).kind).toBe(
      'ask'
    )
  })

  it('shows the merge while the default branch stands at it, whatever the choice', () => {
    const merge = { before: 'main-1', commit: 'merge-1', tip: 'tip-1', sessionId: 's' }
    const merged = { ...facts, ahead: 0, targetTip: 'merge-1' }
    expect(localMergeBar('s', 'ask', merged, { merge })).toEqual({ kind: 'merged' })
    expect(localMergeBar('s', 'manual', merged, { merge })).toEqual({ kind: 'merged' })
    expect(localMergeBar('s', 'ask', { ...merged, targetTip: 'main-2' }, { merge })).toEqual({
      kind: 'none'
    })
  })

  it('shows a merge only to its session while visible, and ignores legacy merges', () => {
    const merge = { before: 'main-1', commit: 'merge-1', tip: 'tip-1', sessionId: 's' }
    const merged = { ...facts, ahead: 0, targetTip: 'merge-1' }
    expect(localMergeBar('other', 'ask', merged, { merge })).toEqual({ kind: 'none' })
    expect(localMergeBar('s', 'ask', merged, { merge: { ...merge, hidden: true } })).toEqual({
      kind: 'none'
    })
    const legacy = { before: merge.before, commit: merge.commit, tip: merge.tip }
    expect(localMergeBar('s', 'ask', merged, { merge: legacy })).toEqual({ kind: 'none' })
    expect(localMergeBar('other', 'ask', facts, { merge }).kind).toBe('ask')
  })

  it('shows a refusal only while the branch stays at the tip it was made at', () => {
    const unsaved = { kind: 'unsaved' as const, files: ['a.txt'], tip: 'tip-1' }
    expect(localMergeBar('s', 'ask', facts, { refused: unsaved })).toEqual({
      kind: 'unsaved',
      files: ['a.txt']
    })
    expect(localMergeBar('s', 'merge', facts, { refused: { ...unsaved, kind: 'clash' } })).toEqual({
      kind: 'clash',
      files: ['a.txt'],
      orchestrator: true
    })
    expect(localMergeBar('s', 'ask', { ...facts, tip: 'tip-2' }, { refused: unsaved }).kind).toBe(
      'ask'
    )
    expect(localMergeBar('s', 'manual', facts, { refused: unsaved })).toEqual({ kind: 'none' })
  })

  it('drops an unsaved refusal once the folder has nothing unsaved', () => {
    const unsaved = { kind: 'unsaved' as const, files: ['a.txt'], tip: 'tip-1' }
    expect(
      localMergeBar('s', 'ask', { ...facts, mainDirty: false }, { refused: unsaved }).kind
    ).toBe('ask')
    const clash = { ...unsaved, kind: 'clash' as const }
    expect(localMergeBar('s', 'ask', { ...facts, mainDirty: false }, { refused: clash }).kind).toBe(
      'clash'
    )
  })

  it('shows a given task while it is in the merge queue', () => {
    expect(localMergeBar('s', 'ask', { ...facts, queuePlace: 2 }, { given: true })).toEqual({
      kind: 'given',
      place: 2
    })
    expect(localMergeBar('s', 'ask', facts, { given: true })).toEqual({ kind: 'none' })
  })
})

describe('hideLocalMergeOnTurnStart', () => {
  it('hides only the merging session’s bar and keeps it hidden through a restart', () => {
    const state = defaultState()
    state.tasks = [
      taskOf('t', {
        localMerge: { merge: { before: 'a', commit: 'b', tip: 'c', sessionId: 's' } }
      })
    ]
    state.sessions = [sessionOf('s', { taskId: 't' }), sessionOf('other', { taskId: 't' })]
    hideLocalMergeOnTurnStart(state, 'other')
    expect(state.tasks[0].localMerge?.merge?.hidden).toBeUndefined()
    hideLocalMergeOnTurnStart(state, 's')
    const restored = parseState(JSON.stringify(state))
    expect(restored?.tasks[0].localMerge?.merge?.hidden).toBe(true)
    expect(
      localMergeBar(
        's',
        'ask',
        { ...facts, ahead: 0, targetTip: 'b' },
        restored?.tasks[0].localMerge
      )
    ).toEqual({ kind: 'none' })
  })

  it('does nothing when the session, task or merge has gone', () => {
    const state = defaultState()
    expect(() => hideLocalMergeOnTurnStart(state, 's')).not.toThrow()
    state.sessions = [sessionOf('s', { taskId: 't' })]
    expect(() => hideLocalMergeOnTurnStart(state, 's')).not.toThrow()
    state.tasks = [taskOf('t')]
    expect(() => hideLocalMergeOnTurnStart(state, 's')).not.toThrow()
    expect(state.tasks[0].localMerge).toBeUndefined()
  })
})

describe('offersLocalMerge', () => {
  const stateOf = (task: Task, session: Session): AppState =>
    ({ tasks: [task], sessions: [session] }) as unknown as AppState
  const offered = (task: Partial<Task>, patch: Partial<Session> = {}): boolean => {
    const session = sessionOf('s', { taskId: 't', ...patch })
    return offersLocalMerge(stateOf(taskOf('t', task), session), session)
  }

  it('offers the bar under an author’s session whose turn has ended', () => {
    expect(offered({})).toBe(true)
    expect(offered({}, { status: 'running' })).toBe(false)
    expect(offered({}, { status: 'queued' })).toBe(false)
  })

  it('never offers it to orchestrator work, planners, checkers or adopted tasks', () => {
    expect(offered({ builderSessionId: 's' })).toBe(false)
    expect(offered({ orchestratorHome: true })).toBe(false)
    expect(offered({ adopted: true })).toBe(false)
    expect(offered({}, { planner: true })).toBe(false)
    expect(offered({}, { checker: { chain: 'c', item: 'W1', step: 'review', reminders: 0 } })).toBe(
      false
    )
    expect(offered({ builderSessionId: 's', localMerge: { given: true } })).toBe(true)
  })
})

describe('queuePlace', () => {
  const at = '2026-11-20T09:00:00.000Z'
  const events: OrchestratorEvent[] = [
    {
      type: 'goal-added',
      at,
      goal: { id: 'g', text: 'g', source: { kind: 'words' }, urgent: false }
    },
    {
      type: 'goal-added',
      at,
      goal: { id: 'u', text: 'u', source: { kind: 'words' }, urgent: true }
    },
    {
      type: 'tasks-planned',
      at,
      goalId: 'g',
      tasks: ['a', 'b', 'c'].map((id) => ({ id, title: id, dependsOn: [], ...TASK_PLAN }))
    },
    {
      type: 'tasks-planned',
      at,
      goalId: 'u',
      tasks: [{ id: 'd', title: 'd', dependsOn: [], ...TASK_PLAN }]
    },
    ...['a', 'b', 'd'].map((taskId): OrchestratorEvent => ({
      type: 'task-started',
      at,
      taskId,
      molyTaskId: `m-${taskId}`
    })),
    { type: 'task-step-reached', at, taskId: 'a', step: 'merged' }
  ]
  const state = events.reduce(reduceOrchestrator, newOrchestrator('p', []))

  it('counts the started tasks not merged yet, urgent goals first', () => {
    expect(queuePlace(state, 'm-d')).toBe(1)
    expect(queuePlace(state, 'm-b')).toBe(2)
    expect(queuePlace(state, 'm-a')).toBeNull()
    expect(queuePlace(state, 'm-x')).toBeNull()
  })
})

describe('endedCleanly', () => {
  const turn: TurnEnd = {
    started: true,
    retrying: false,
    sessionId: 's',
    origins: ['user'],
    stopReason: 'end_turn',
    error: null,
    finalMessage: ''
  }

  it('takes only a turn that ran to its end without an error and is not retried', () => {
    expect(endedCleanly(turn)).toBe(true)
    expect(endedCleanly({ ...turn, started: false })).toBe(false)
    expect(endedCleanly({ ...turn, retrying: true })).toBe(false)
    expect(endedCleanly({ ...turn, stopReason: 'cancelled' })).toBe(false)
    expect(endedCleanly({ ...turn, stopReason: 'error', error: new Error('cut') })).toBe(false)
  })
})

describe('turnEndAction', () => {
  const branch = { tip: 'tip-1', ahead: 1, inFolder: false }

  it('merges or hands over by the project’s own choice, and does nothing otherwise', () => {
    expect(turnEndAction('merge', branch, false)).toBe('merge')
    expect(turnEndAction('orchestrator', branch, false)).toBe('hand-over')
    expect(turnEndAction('ask', branch, false)).toBeNull()
    expect(turnEndAction('manual', branch, false)).toBeNull()
  })

  it('acts once per branch tip and never on a given task', () => {
    expect(turnEndAction('merge', branch, false, { triedAt: 'tip-1' })).toBeNull()
    expect(turnEndAction('merge', { ...branch, tip: 'tip-2' }, false, { triedAt: 'tip-1' })).toBe(
      'merge'
    )
    expect(turnEndAction('orchestrator', branch, false, { given: true })).toBeNull()
  })

  it('waits for the other sessions of the task and needs commits to bring in', () => {
    expect(turnEndAction('merge', branch, true)).toBeNull()
    expect(turnEndAction('merge', { ...branch, ahead: 0 }, false)).toBeNull()
    expect(turnEndAction('merge', { ...branch, inFolder: true }, false)).toBeNull()
  })
})
