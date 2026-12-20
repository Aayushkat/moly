import { describe, expect, it } from 'vitest'
import { parseOrchestrator } from '../../src/main/orchestrator/schema'
import { nextMergeBatch, splitMergeBatch } from '../../src/shared/orchestrator/merge-batch'
import { mergeInFlight, mergeQueue, mergeTesting } from '../../src/shared/orchestrator/merge-queue'
import { reduceOrchestrator } from '../../src/shared/orchestrator/reducer'
import {
  newOrchestrator,
  type OrchestratorEvent,
  type OrchestratorState,
  type TaskMerge
} from '../../src/shared/orchestrator/state'
import { TASK_PLAN, orchestratorTask } from '../fixtures/orchestrator'

const at = '2026-12-19T09:00:00.000Z'
const NAMES = ['a', 'b', 'c', 'd', 'e', 'f']

const mergeOf = (taskId: string): TaskMerge => ({
  branch: `branch-${taskId}`,
  target: 'main',
  before: 'before',
  commit: `merge-${taskId}`,
  tip: `tip-${taskId}`,
  by: 'autopilot'
})
const merged = (taskId: string, by: TaskMerge['by'] = 'autopilot'): OrchestratorEvent => ({
  type: 'task-step-reached',
  at,
  taskId,
  step: 'merged',
  merge: { ...mergeOf(taskId), by }
})
const started = (taskId: string): OrchestratorEvent[] => [
  { type: 'task-started', at, taskId, molyTaskId: `worktree-${taskId}` },
  {
    type: 'task-step-reached',
    at: `2026-12-19T09:00:0${NAMES.indexOf(taskId)}.000Z`,
    taskId,
    step: 'ready'
  }
]
const landed = (base: string): OrchestratorEvent => ({ type: 'merge-batch-landed', at, base })
const batchStarted = (...taskIds: string[]): OrchestratorEvent => ({
  type: 'merge-batch-started',
  at,
  taskIds,
  target: 'main',
  base: 'base-1'
})

function board(...events: OrchestratorEvent[]): OrchestratorState {
  const setup: OrchestratorEvent[] = [
    {
      type: 'goal-added',
      at,
      goal: { id: 'g', text: 'g', source: { kind: 'words' }, urgent: false }
    },
    {
      type: 'tasks-planned',
      at,
      goalId: 'g',
      tasks: NAMES.map((id) => ({ id, title: `Task ${id}`, dependsOn: [], ...TASK_PLAN }))
    },
    { type: 'settings-changed', at, settings: { autopilot: 'full', mergeOnItsOwn: true } },
    ...NAMES.flatMap(started)
  ]
  return [...setup, ...events].reduce(reduceOrchestrator, newOrchestrator('p', []))
}

const ids = (tasks: { id: string }[]): string[] => tasks.map(({ id }) => id)

describe('nextMergeBatch', () => {
  const queue = NAMES.map((id) => orchestratorTask({ id }))

  it('takes the first five tasks of the queue in order', () => {
    expect(ids(nextMergeBatch(queue, () => false))).toEqual(['a', 'b', 'c', 'd', 'e'])
    expect(nextMergeBatch([], () => false)).toEqual([])
  })

  it('takes a head that merges alone by itself, and stops before one that does behind it', () => {
    expect(ids(nextMergeBatch(queue, ({ id }) => id === 'a'))).toEqual(['a'])
    expect(ids(nextMergeBatch(queue, ({ id }) => id === 'c'))).toEqual(['a', 'b'])
  })
})

describe('splitMergeBatch', () => {
  const batch = { taskIds: ['a', 'b', 'c', 'd', 'e'], target: 'main', base: 'x', pending: [['f']] }

  it('tests the larger half and keeps the other ahead of the halves already waiting', () => {
    expect(splitMergeBatch(batch)).toEqual({
      ...batch,
      taskIds: ['a', 'b', 'c'],
      pending: [['d', 'e'], ['f']]
    })
  })

  it('cannot split one task', () => {
    expect(splitMergeBatch({ ...batch, taskIds: ['a'] })).toBeNull()
  })
})

describe('the merge batch in the board', () => {
  const failedBatch = (): OrchestratorState =>
    board(batchStarted('a', 'b', 'c', 'd', 'e'), { type: 'merge-batch-split', at })

  it('holds the batch as the head of the queue while the rest wait behind it', () => {
    const state = board(batchStarted('a', 'b', 'c'))
    expect(ids(mergeTesting(state))).toEqual(['a', 'b', 'c'])
    expect(ids(mergeQueue(state))).toEqual(['d', 'e', 'f'])
  })

  it('bisects: the second half waits first in the queue, then tests once the first landed', () => {
    const state = failedBatch()
    expect(state.mergeBatch).toMatchObject({ taskIds: ['a', 'b', 'c'], pending: [['d', 'e']] })
    expect(ids(mergeQueue(state))).toEqual(['d', 'e', 'f'])
    const firstHalf = [...['a', 'b', 'c'].map((id) => merged(id)), landed('base-2')].reduce(
      reduceOrchestrator,
      state
    )
    expect(firstHalf.mergeBatch).toEqual({
      taskIds: ['d', 'e'],
      target: 'main',
      base: 'base-2',
      pending: []
    })
    const done = [...['d', 'e'].map((id) => merged(id)), landed('base-3')].reduce(
      reduceOrchestrator,
      firstHalf
    )
    expect(done.mergeBatch).toBeUndefined()
    expect(ids(mergeQueue(done))).toEqual(['f'])
  })

  it('invalidates the batch when a member under test leaves ready', () => {
    const state = board(batchStarted('a', 'b', 'c'))
    const leaves: OrchestratorEvent[] = [
      { type: 'task-put-aside', at, taskId: 'b' },
      { type: 'task-accept-asked', at, taskId: 'b' },
      { type: 'task-merge-conflict', at, taskId: 'b', target: 'main' }
    ]
    for (const event of leaves)
      expect(reduceOrchestrator(state, event).mergeBatch, event.type).toBeUndefined()
  })

  it('drops a waiting member out of its half and keeps the batch under test', () => {
    const state = reduceOrchestrator(failedBatch(), { type: 'task-put-aside', at, taskId: 'd' })
    expect(state.mergeBatch).toMatchObject({ taskIds: ['a', 'b', 'c'], pending: [['e']] })
    const empty = reduceOrchestrator(state, { type: 'task-put-aside', at, taskId: 'e' })
    expect(empty.mergeBatch?.pending).toEqual([])
  })

  it('keeps the batch while its members land one by one, and nothing else merges until it is recorded', () => {
    const state = reduceOrchestrator(board(batchStarted('a', 'b')), merged('a'))
    expect(state.mergeBatch).toBeDefined()
    expect(ids(mergeTesting(state))).toEqual(['b'])
    const landedAll = reduceOrchestrator(state, merged('b'))
    expect(mergeTesting(landedAll)).toEqual([])
    expect(mergeInFlight(landedAll)).toBe(true)
    expect(mergeInFlight(reduceOrchestrator(landedAll, landed('base-2')))).toBe(false)
  })

  it('invalidates the batch when the author merges a member, or its merge is undone', () => {
    expect(
      reduceOrchestrator(board(batchStarted('a', 'b')), merged('b', 'author')).mergeBatch
    ).toBeUndefined()
    const undone = reduceOrchestrator(
      reduceOrchestrator(board(batchStarted('a', 'b')), merged('a')),
      { type: 'merge-undone', at, taskId: 'a', how: 'restore', branch: 'branch-a', target: 'main' }
    )
    expect(undone.mergeBatch).toBeUndefined()
  })

  it('invalidates the batch when the goal of a member is held', () => {
    const state = reduceOrchestrator(board(batchStarted('a', 'b')), {
      type: 'goal-held',
      at,
      goalId: 'g'
    })
    expect(state.mergeBatch).toBeUndefined()
  })

  it('gives up the batch and the halves it held back', () => {
    const state = reduceOrchestrator(failedBatch(), { type: 'merge-batch-dropped', at })
    expect(state.mergeBatch).toBeUndefined()
    expect(ids(mergeQueue(state))).toEqual(['a', 'b', 'c', 'd', 'e', 'f'])
  })

  it('refuses events that do not fit the batch', () => {
    const state = board(batchStarted('a', 'b'))
    expect(() => reduceOrchestrator(state, batchStarted('c'))).toThrow()
    expect(() => reduceOrchestrator(state, landed('x'))).toThrow()
    expect(() =>
      reduceOrchestrator(board(batchStarted('a')), { type: 'merge-batch-split', at })
    ).toThrow()
    expect(() => reduceOrchestrator(board(), { type: 'merge-batch-dropped', at })).toThrow()
    expect(() => reduceOrchestrator(board(), batchStarted('a', 'a'))).toThrow()
    expect(() => reduceOrchestrator(board(), batchStarted(...NAMES))).toThrow()
    expect(() => reduceOrchestrator(board(merged('a')), batchStarted('a', 'b'))).toThrow()
    expect(() =>
      reduceOrchestrator(board({ type: 'task-put-aside', at, taskId: 'a' }), batchStarted('a'))
    ).toThrow()
  })
})

describe('the saved board', () => {
  it('keeps the batch and its waiting halves across a restart', () => {
    const state = board(batchStarted('a', 'b', 'c', 'd'), { type: 'merge-batch-split', at })
    const parsed = parseOrchestrator(JSON.stringify(state), 'p')
    expect(parsed.ok && parsed.state.mergeBatch).toEqual({
      taskIds: ['a', 'b'],
      target: 'main',
      base: 'base-1',
      pending: [['c', 'd']]
    })
    expect(parsed.ok && parsed.state.log.at(-1)?.type).toBe('merge-batch-split')
  })

  it('drops a batch the board cannot hold when it loads', () => {
    const load = (mergeBatch: object): unknown => {
      const parsed = parseOrchestrator(JSON.stringify({ ...board(), mergeBatch }), 'p')
      return parsed.ok && parsed.state.mergeBatch?.taskIds
    }
    const batch = { target: 'main', base: 'x', pending: [] }
    for (const broken of [
      { ...batch, taskIds: ['a', 'gone'] },
      { ...batch, taskIds: ['a', 'a'] },
      { ...batch, taskIds: ['a'], pending: [['a']] },
      { ...batch, taskIds: NAMES }
    ])
      expect(load(broken)).toBeUndefined()
    expect(load({ ...batch, taskIds: ['a', 'b'] })).toEqual(['a', 'b'])
  })

  it('loads a board saved before batches existed', () => {
    const parsed = parseOrchestrator(JSON.stringify(board()), 'p')
    expect(parsed.ok && parsed.state.mergeBatch).toBeUndefined()
  })
})
