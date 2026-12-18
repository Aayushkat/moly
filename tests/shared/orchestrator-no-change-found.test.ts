import { describe, expect, it } from 'vitest'
import { t } from '../../src/renderer/src/strings/t'
import { fullRunWanted } from '../../src/shared/orchestrator/full-run'
import {
  acceptOrder,
  unblockedReady,
  unchangedMode,
  waitsForAccept
} from '../../src/shared/orchestrator/merging'
import { mergeQueue } from '../../src/shared/orchestrator/merge-queue'
import { tasksToStart } from '../../src/shared/orchestrator/queue'
import { checkStalls } from '../../src/shared/orchestrator/stalls'
import { waitsFor } from '../../src/renderer/src/orchestrator-task-view'
import { reduceOrchestrator } from '../../src/shared/orchestrator/reducer'
import {
  newOrchestrator,
  type GoalSource,
  type OrchestratorEvent,
  type OrchestratorState,
  type PlannedTask
} from '../../src/shared/orchestrator/state'
import { TASK_PLAN } from '../fixtures/orchestrator'

const at = '2026-11-19T09:00:00.000Z'
const now = '2026-11-19T10:00:00.000Z'

const planned = (id: string, dependsOn: string[] = []): PlannedTask => ({
  id,
  title: `Task ${id}`,
  dependsOn,
  ...TASK_PLAN,
  files: ['src/shared.ts']
})

const started = (taskId: string): OrchestratorEvent => ({
  type: 'task-started',
  at,
  taskId,
  molyTaskId: `worktree-${taskId}`
})
const ready = (taskId: string): OrchestratorEvent => ({
  type: 'task-step-reached',
  at,
  taskId,
  step: 'ready'
})
const noChangeFound = (taskId: string): OrchestratorEvent => ({
  type: 'task-no-change-found',
  at,
  taskId,
  reason: 'It was already there'
})

const ticket: GoalSource = {
  kind: 'ticket',
  ticket: { provider: 'linear', id: 'ENG-1', title: 'Footer', url: 'https://linear.app/x' }
}

// A goal from a ticket plans a, then b after a sharing its files, then c after b, on full autopilot
// that merges on its own.
function orchestrator(...events: OrchestratorEvent[]): OrchestratorState {
  const base: OrchestratorEvent[] = [
    { type: 'settings-changed', at, settings: { autopilot: 'full', mergeOnItsOwn: true } },
    { type: 'goal-added', at, goal: { id: 'g', text: 'g', source: ticket, urgent: false } },
    {
      type: 'tasks-planned',
      at,
      goalId: 'g',
      tasks: [planned('a'), planned('b', ['a']), planned('c', ['b'])]
    }
  ]
  return [...base, ...events].reduce(reduceOrchestrator, newOrchestrator('p', []))
}

const ids = (tasks: { id: string }[]): string[] => tasks.map(({ id }) => id)

describe('unchangedMode', () => {
  const asked = { noChangeFound: { reason: 'r', at } }

  it('leaves only a goal from a tracker ticket for the author to close', () => {
    expect(unchangedMode(ticket, {}, false)).toBe('ask')
    const others: GoalSource[] = [
      { kind: 'words' },
      { kind: 'backlog', itemId: 'i' },
      { kind: 'session', sessionId: 's', sessionTitle: 'S' },
      { kind: 'full-run' },
      { kind: 'steady-test', test: 'x' }
    ]
    for (const source of others) expect(unchangedMode(source, {}, false)).toBe('close')
  })

  it('closes a task held for the author once its worktree is gone, and only such a task', () => {
    expect(unchangedMode(ticket, asked, true)).toBe('close')
    expect(unchangedMode(ticket, asked, false)).toBe('ask')
    expect(unchangedMode(ticket, {}, true)).toBe('ask')
  })
})

describe('task-no-change-found', () => {
  it("keeps the builder's reason on a ready task, and refuses a task that is not ready", () => {
    const state = orchestrator(started('a'), ready('a'), noChangeFound('a'))
    expect(state.tasks[0].noChangeFound).toEqual({ reason: 'It was already there', at })
    expect(() => orchestrator(started('a'), noChangeFound('a'))).toThrow(
      t('errors.orchestrator.noChangeNotReady', { title: 'Task a' })
    )
  })

  it('goes once the task leaves ready', () => {
    const state = orchestrator(started('a'), ready('a'), noChangeFound('a'), {
      type: 'task-step-reached',
      at,
      taskId: 'a',
      step: 'merged',
      noChange: true
    })
    expect(state.tasks[0].noChangeFound).toBeUndefined()
  })
})

describe('a ready task with nothing to merge', () => {
  it('waits for the author whatever the timer decided, and never merges on its own', () => {
    const state = orchestrator(started('a'), ready('a'), noChangeFound('a'))
    expect(waitsForAccept(state, state.tasks[0])).toBe(true)
    expect(unblockedReady(state)).toEqual([])
    expect(mergeQueue(state)).toEqual([])
  })

  it('is what Accept on it closes, alone', () => {
    const state = orchestrator(started('a'), ready('a'), noChangeFound('a'))
    const accepted = acceptOrder(state, 'a')
    expect('order' in accepted && ids(accepted.order)).toEqual(['a'])
  })

  it('lets the task after it start, though it shares its files, and says it waits for no task', () => {
    const state = orchestrator(started('a'), ready('a'), noChangeFound('a'))
    expect(ids(tasksToStart(state, 5, 5))).toEqual(['b'])
    expect(waitsFor(state.tasks[1], state, false)).not.toContain('Task a')
  })

  it('frees the task after it while put aside, so the queue is not reported stopped', () => {
    const state = orchestrator(started('a'), ready('a'), noChangeFound('a'), {
      type: 'task-put-aside',
      at,
      taskId: 'a'
    })
    expect(ids(tasksToStart(state, 5, 5))).toEqual(['b'])
    const report = checkStalls({
      state,
      app: { sessions: [], tasks: [], pendingPrompts: [] },
      testing: new Set(),
      watches: new Map(),
      now,
      autoCeiling: 5
    })
    expect(report.queue).toBeNull()
  })

  it('lets the task after it merge, on its own and on Accept, without merging it', () => {
    const state = orchestrator(
      started('a'),
      ready('a'),
      noChangeFound('a'),
      started('b'),
      ready('b')
    )
    expect(ids(unblockedReady(state))).toEqual(['b'])
    expect(ids(mergeQueue(state))).toEqual(['b'])
    const accepted = acceptOrder(state, 'b')
    expect('order' in accepted && ids(accepted.order)).toEqual(['b'])
  })

  it('leaves work for the queue, so no full run starts while the task after it can start', () => {
    const state = orchestrator(
      { type: 'settings-changed', at, settings: { runAllTests: 'stops-and-every-10' } },
      started('a'),
      ready('a'),
      noChangeFound('a')
    )
    expect(
      fullRunWanted({ ...state, fullRun: { ...state.fullRun, mergedSinceRun: ['x'] } }, false)
    ).toBeNull()
  })
})
