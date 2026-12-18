import { expect, it } from 'vitest'
import { parseOrchestrator } from '../../src/main/orchestrator/schema'
import { reduceOrchestrator } from '../../src/shared/orchestrator/reducer'
import { newOrchestrator, type OrchestratorEvent } from '../../src/shared/orchestrator/state'
import { TASK_PLAN } from '../fixtures/orchestrator'
import { taskStop } from '../../src/shared/orchestrator/auto-retry'

const at = '2026-12-04T09:00:00.000Z'
const buildingTask: OrchestratorEvent[] = [
  {
    type: 'goal-added',
    at,
    goal: { id: 'g', text: 'g', source: { kind: 'words' }, urgent: false }
  },
  {
    type: 'tasks-planned',
    at,
    goalId: 'g',
    tasks: [{ id: 'a', title: 'A', dependsOn: [], ...TASK_PLAN }]
  },
  { type: 'task-started', at, taskId: 'a', molyTaskId: 'w' }
]

const saved = (events: OrchestratorEvent[]): string =>
  JSON.stringify(events.reduce(reduceOrchestrator, newOrchestrator('p', [])))

it('keeps why a task is stuck, on the task and its event, through the saved file', () => {
  const reason = 'Grok could not start: grok not found on PATH'
  const parsed = parseOrchestrator(
    saved([...buildingTask, { type: 'task-stuck', kind: 'other', at, taskId: 'a', reason }]),
    'p'
  )
  expect(parsed.ok && parsed.state.tasks[0].stuckReason).toBe(reason)
  expect(parsed.ok && parsed.state.log.at(-1)).toMatchObject({
    type: 'task-stuck',
    kind: 'other',
    reason
  })
})

it('loads a task saved stuck before it carried a reason', () => {
  const parsed = parseOrchestrator(
    saved([...buildingTask, { type: 'task-stuck', kind: 'other', at, taskId: 'a' }]),
    'p'
  )
  expect(parsed.ok && parsed.state.tasks[0]).toMatchObject({ status: 'stuck' })
  expect(parsed.ok && parsed.state.tasks[0].stuckReason).toBeUndefined()
})

it('reads a board saved with the old merges-next mark and drops the mark', () => {
  const state = JSON.parse(saved(buildingTask)) as { tasks: Record<string, unknown>[] }
  state.tasks[0].mergesNextSince = at
  const parsed = parseOrchestrator(JSON.stringify(state), 'p')
  expect(parsed.ok && parsed.state.tasks[0]).toMatchObject({ id: 'a', status: 'running' })
  expect(parsed.ok && 'mergesNextSince' in parsed.state.tasks[0]).toBe(false)
})

it('reads a stuck event logged without a kind as other, and keeps the stop it gives the task', () => {
  const file = JSON.parse(saved(buildingTask)) as {
    log: Record<string, unknown>[]
    tasks: Record<string, unknown>[]
  }
  file.log.push({ type: 'task-stuck', at, taskId: 'a' })
  file.tasks[0] = { ...file.tasks[0], status: 'stuck', stop: { kind: 'limit', at } }
  const parsed = parseOrchestrator(JSON.stringify(file), 'p')
  expect(parsed.ok && parsed.state.log.at(-1)).toMatchObject({ type: 'task-stuck', kind: 'other' })
  expect(parsed.ok && parsed.state.tasks[0].stop).toEqual({ kind: 'limit', at })
})

it('reads a task stuck before stops were kept as tests failed when out of rounds, else other', () => {
  const stuck = JSON.parse(saved(buildingTask)) as { tasks: Record<string, unknown>[] }
  stuck.tasks[0] = { ...stuck.tasks[0], status: 'stuck' }
  const parsed = parseOrchestrator(JSON.stringify(stuck), 'p')
  if (!parsed.ok) throw new Error('the stuck task did not load')
  const [task] = parsed.state.tasks
  expect(taskStop(task)).toEqual({ kind: 'other' })
  const check = { phase: 'tests' as const, failedRounds: 3, extraRounds: 0 }
  expect(taskStop({ ...task, step: 'checking', check })).toEqual({ kind: 'tests-failed' })
  expect(taskStop({ ...task, step: 'checking', check: { ...check, extraRounds: 1 } })).toEqual({
    kind: 'other'
  })
})

it('keeps the automatic tries and the noted main through the saved file, and loads a task saved without them', () => {
  const stuck: OrchestratorEvent[] = [
    ...buildingTask,
    { type: 'task-stuck', kind: 'limit', at, taskId: 'a' },
    { type: 'task-stop-noted', at, taskId: 'a', main: 'abc123' }
  ]
  const old = parseOrchestrator(saved(stuck), 'p')
  expect(old.ok && old.state.tasks[0].stop).toEqual({ kind: 'limit', at, main: 'abc123' })
  expect(old.ok && old.state.tasks[0].autoTries).toBeUndefined()
  const tried = parseOrchestrator(
    saved([
      ...stuck,
      { type: 'task-auto-retried', at, taskId: 'a', cause: 'waited', fromMain: 'clean' }
    ]),
    'p'
  )
  expect(tried.ok && tried.state.tasks[0]).toMatchObject({
    autoTries: 1,
    lastAutoTry: { cause: 'waited', at }
  })
  expect(tried.ok && tried.state.log.at(-1)).toMatchObject({
    type: 'task-auto-retried',
    fromMain: 'clean'
  })
})

it('refuses a task saved with more automatic tries than are allowed', () => {
  const file = JSON.parse(saved(buildingTask)) as { tasks: Record<string, unknown>[] }
  file.tasks[0].autoTries = 3
  expect(parseOrchestrator(JSON.stringify(file), 'p').ok).toBe(false)
})
