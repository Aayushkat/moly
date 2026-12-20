import { describe, expect, it } from 'vitest'
import {
  builderIsAlive,
  reconcileTasks,
  type Correction,
  type TaskReality
} from '../../src/shared/orchestrator/reconcile'
import { reduceOrchestrator } from '../../src/shared/orchestrator/reducer'
import {
  newOrchestrator,
  type OrchestratorEvent,
  type OrchestratorState
} from '../../src/shared/orchestrator/state'
import { defaultState } from '../../src/main/store'
import type { PendingPrompt } from '../../src/shared/types'
import { sessionOf } from '../fixtures/session'
import { TASK_PLAN } from '../fixtures/orchestrator'

const at = '2026-11-16T09:00:00.000Z'
const now = '2026-11-16T10:00:00.000Z'

const reality = (patch: Partial<TaskReality> = {}): TaskReality => ({
  worktree: true,
  branch: true,
  unchanged: false,
  inMain: false,
  builderAlive: true,
  checkersAlive: false,
  ...patch
})

function orchestrator(...later: OrchestratorEvent[]): OrchestratorState {
  const events: OrchestratorEvent[] = [
    {
      type: 'goal-added',
      at,
      goal: { id: 'g', text: 'g', source: { kind: 'words' }, urgent: false }
    },
    {
      type: 'tasks-planned',
      at,
      goalId: 'g',
      tasks: [{ id: 't', title: 'Run state store', dependsOn: [], ...TASK_PLAN }]
    },
    { type: 'task-started', at, taskId: 't', molyTaskId: 'm' },
    ...later
  ]
  return events.reduce(reduceOrchestrator, newOrchestrator('p', []))
}

const reconcile = (state: OrchestratorState, found: TaskReality): Correction[] =>
  reconcileTasks(state, new Map([['t', found]]), now)

describe('reconciling tasks with reality', () => {
  it('leaves a task alone when reality agrees', () => {
    expect(reconcile(orchestrator(), reality())).toEqual([])
  })

  it('makes a task whose branch is already in main merged, at any step', () => {
    const [correction] = reconcile(orchestrator(), reality({ inMain: true, worktree: false }))
    expect(correction).toEqual({
      taskId: 't',
      event: { type: 'task-found-merged', at: now, taskId: 't' },
      remedy: null
    })
    const merged = reduceOrchestrator(orchestrator(), correction.event)
    expect(merged.tasks[0]).toMatchObject({ step: 'merged', status: 'idle' })
    expect(reconcile(merged, reality({ inMain: true }))).toEqual([])
  })

  it('makes a task stuck when its worktree or branch is gone, once', () => {
    const [lost] = reconcile(orchestrator(), reality({ worktree: false }))
    expect(lost.event).toEqual({
      type: 'task-found-lost',
      at: now,
      taskId: 't',
      missing: 'worktree'
    })
    const [branch] = reconcile(orchestrator(), reality({ branch: false }))
    expect(branch.event).toMatchObject({ missing: 'branch' })
    const stuck = reduceOrchestrator(orchestrator(), lost.event)
    expect(stuck.tasks[0].status).toBe('stuck')
    expect(reconcile(stuck, reality({ worktree: false }))).toEqual([])
  })

  it('leaves a ready task whose worktree is gone to its next close when its branch has nothing to merge', () => {
    const ready = orchestrator({ type: 'task-step-reached', at, taskId: 't', step: 'ready' })
    expect(reconcile(ready, reality({ worktree: false, unchanged: true }))).toEqual([])
    const [lost] = reconcile(ready, reality({ worktree: false }))
    expect(lost.event).toMatchObject({ type: 'task-found-lost', missing: 'worktree' })
  })

  it('continues a dead builder from its step without changing the task', () => {
    const state = orchestrator()
    const [correction] = reconcile(state, reality({ builderAlive: false }))
    expect(correction).toEqual({
      taskId: 't',
      event: { type: 'task-found-builder-stopped', at: now, taskId: 't' },
      remedy: 'continue-builder'
    })
    expect(reduceOrchestrator(state, correction.event).tasks[0]).toEqual(state.tasks[0])
  })

  it('runs tests again when the run that was checking is gone', () => {
    const state = orchestrator({ type: 'task-step-reached', at, taskId: 't', step: 'checking' })
    const [correction] = reconcile(state, reality({ builderAlive: false }))
    expect(correction).toEqual({
      taskId: 't',
      event: { type: 'task-found-tests-stopped', at: now, taskId: 't' },
      remedy: 'rerun-tests'
    })
    expect(reduceOrchestrator(state, correction.event).tasks[0]).toEqual(state.tasks[0])
  })

  it('starts the checks again only when neither the builder nor a checker is at work on them', () => {
    const state = orchestrator({ type: 'task-checking', at, taskId: 't', phase: 'checks' })
    expect(reconcile(state, reality({ builderAlive: false, checkersAlive: true }))).toEqual([])
    expect(reconcile(state, reality())).toEqual([])
    expect(reconcile(state, reality({ builderAlive: false }))).toEqual([
      {
        taskId: 't',
        event: { type: 'task-found-checks-stopped', at: now, taskId: 't' },
        remedy: 'restart-checks'
      }
    ])
  })

  it('continues a builder that stopped while fixing a failed round', () => {
    const state = orchestrator(
      { type: 'task-checking', at, taskId: 't', phase: 'tests' },
      { type: 'task-round-failed', at, taskId: 't' }
    )
    expect(reconcile(state, reality())).toEqual([])
    expect(reconcile(state, reality({ builderAlive: false }))).toMatchObject([
      { event: { type: 'task-found-builder-stopped' }, remedy: 'continue-builder' }
    ])
  })

  it('does not touch a ready task, a waiting task or a task without a snapshot', () => {
    const ready = orchestrator({ type: 'task-step-reached', at, taskId: 't', step: 'ready' })
    expect(reconcile(ready, reality({ builderAlive: false }))).toEqual([])
    const waiting = orchestrator({ type: 'task-waits', at, taskId: 't', until: now })
    expect(reconcile(waiting, reality({ builderAlive: false }))).toEqual([])
    expect(reconcileTasks(orchestrator(), new Map(), now)).toEqual([])
  })

  it('leaves a task put aside alone when no builder covers it or its worktree or branch is gone', () => {
    const aside = orchestrator({ type: 'task-put-aside', at, taskId: 't' })
    expect(reconcile(aside, reality({ builderAlive: false }))).toEqual([])
    expect(reconcile(aside, reality({ worktree: false, builderAlive: false }))).toEqual([])
    expect(reconcile(aside, reality({ branch: false, builderAlive: false }))).toEqual([])
  })
})

describe('a builder being alive', () => {
  const prompt = (sessionId: string): PendingPrompt => ({
    id: 'q',
    sessionId,
    text: 'Continue',
    status: 'queued',
    createdAt: at,
    origin: 'continue',
    fromSessionId: null,
    startsTurn: true,
    images: []
  })

  it('needs a live session that works or has a prompt waiting, and is not held for the author', () => {
    const state = defaultState()
    state.sessions.push(sessionOf('s'))
    expect(builderIsAlive(state, 's')).toBe(false)
    expect(builderIsAlive(state, undefined)).toBe(false)
    expect(builderIsAlive(state, 'gone')).toBe(false)
    state.sessions[0].status = 'running'
    expect(builderIsAlive(state, 's')).toBe(true)
    state.sessions[0].status = 'idle'
    state.pendingPrompts.push({ ...prompt('s'), status: 'failed' })
    expect(builderIsAlive(state, 's')).toBe(false)
    state.pendingPrompts.push(prompt('s'))
    expect(builderIsAlive(state, 's')).toBe(true)
    state.sessions[0].quitWork = []
    expect(builderIsAlive(state, 's')).toBe(false)
    state.sessions[0].quitWork = undefined
    state.sessions[0].limitHit = {
      limitId: 'l',
      at: '2030-01-01T00:00:00.000Z',
      window: null,
      resetsAt: at,
      estimated: false,
      error: 'limit'
    }
    expect(builderIsAlive(state, 's')).toBe(true)
    state.sessions[0].limitHit = null
    state.sessions[0].continuationBlocked = true
    expect(builderIsAlive(state, 's')).toBe(true)
    state.sessions[0].continuationBlocked = false
    state.sessions[0].archivedAt = at
    expect(builderIsAlive(state, 's')).toBe(false)
  })

  it('does not count a prompt that never started on a session in error, unless the session is held', () => {
    const state = defaultState()
    state.sessions.push({ ...sessionOf('s'), status: 'error' })
    state.pendingPrompts.push(prompt('s'))
    expect(builderIsAlive(state, 's')).toBe(false)
    state.sessions[0].pausedUntil = now
    expect(builderIsAlive(state, 's')).toBe(true)
  })
})
