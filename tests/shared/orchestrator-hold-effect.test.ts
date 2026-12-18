import { describe, expect, it } from 'vitest'
import { holdEffect, resumeEffect, startedBetween } from '../../src/shared/orchestrator/hold-effect'
import { reduceOrchestrator } from '../../src/shared/orchestrator/reducer'
import {
  newOrchestrator,
  type OrchestratorEvent,
  type OrchestratorState,
  type OrchestratorTask
} from '../../src/shared/orchestrator/state'
import { TASK_PLAN } from '../fixtures/orchestrator'

const at = '2026-12-01T09:00:00.000Z'

const apply = (state: OrchestratorState, ...events: OrchestratorEvent[]): OrchestratorState =>
  events.reduce(reduceOrchestrator, state)

function goal(id: string, ...taskIds: string[]): OrchestratorEvent[] {
  return [
    { type: 'goal-added', at, goal: { id, text: id, source: { kind: 'words' }, urgent: false } },
    {
      type: 'tasks-planned',
      at,
      goalId: id,
      tasks: taskIds.map((taskId) => ({ id: taskId, title: taskId, dependsOn: [], ...TASK_PLAN }))
    }
  ]
}

const started = (taskId: string): OrchestratorEvent => ({
  type: 'task-started',
  at,
  taskId,
  molyTaskId: `worktree-${taskId}`
})
const held = (goalId: string): OrchestratorEvent => ({ type: 'goal-held', at, goalId })
const resumed = (goalId: string): OrchestratorEvent => ({ type: 'goal-resumed', at, goalId })
const titles = (tasks: readonly OrchestratorTask[]): string[] => tasks.map(({ title }) => title)

// Goal a builds a1, has a2 ready and waiting for Accept and a3 queued; goal b waits with b1. One slot.
const board = (): OrchestratorState =>
  apply(
    newOrchestrator('p', []),
    { type: 'settings-changed', at, settings: { tasksAtOnce: 1 } },
    ...goal('a', 'a1', 'a2', 'a3'),
    ...goal('b', 'b1'),
    started('a1'),
    started('a2'),
    { type: 'task-step-reached', at, taskId: 'a2', step: 'ready' }
  )

describe('holdEffect', () => {
  it('counts as stopped only the tasks that were running, and as freed only the slots they held', () => {
    const before = board()
    const effect = holdEffect(before, apply(before, held('a')))
    expect(titles(effect.stopped)).toEqual(['a1'])
    expect(effect.freedSlots).toBe(1)
  })

  it('holds nothing for a goal with no started task', () => {
    const before = board()
    expect(holdEffect(before, apply(before, held('b')))).toEqual({ stopped: [], freedSlots: 0 })
  })

  it('sums several goals', () => {
    const before = apply(board(), started('b1'))
    const effect = holdEffect(before, apply(before, held('a'), held('b')))
    expect(titles(effect.stopped)).toEqual(['a1', 'b1'])
    expect(effect.freedSlots).toBe(2)
  })
})

describe('startedBetween', () => {
  it('names the queued tasks that left the queue', () => {
    const before = board()
    expect(titles(startedBetween(before, apply(before, started('b1'))))).toEqual(['b1'])
    expect(startedBetween(before, before)).toEqual([])
  })
})

describe('resumeEffect', () => {
  it('says which held tasks went on and which still wait for a slot', () => {
    const heldBoard = apply(board(), held('a'))
    const goalIds = new Set(['a'])
    const waiting = apply(heldBoard, resumed('a'))
    expect(resumeEffect(heldBoard, waiting, goalIds)).toMatchObject({ wentOn: [] })
    expect(titles(resumeEffect(heldBoard, waiting, goalIds).waiting)).toEqual(['a1', 'a2'])
    const wentOn = apply(
      waiting,
      { type: 'task-resumed', at, taskId: 'a1' },
      { type: 'task-resumed', at, taskId: 'a2' }
    )
    expect(titles(resumeEffect(heldBoard, wentOn, goalIds).wentOn)).toEqual(['a1', 'a2'])
  })
})
