import { expect, it } from 'vitest'
import { parseOrchestrator } from '../../src/main/orchestrator/schema'
import { reduceOrchestrator } from '../../src/shared/orchestrator/reducer'
import { newOrchestrator, type OrchestratorEvent } from '../../src/shared/orchestrator/state'
import { TASK_PLAN } from '../fixtures/orchestrator'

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
    saved([...buildingTask, { type: 'task-stuck', at, taskId: 'a', reason }]),
    'p'
  )
  expect(parsed.ok && parsed.state.tasks[0].stuckReason).toBe(reason)
  expect(parsed.ok && parsed.state.log.at(-1)).toMatchObject({ type: 'task-stuck', reason })
})

it('loads a task saved stuck before it carried a reason', () => {
  const parsed = parseOrchestrator(
    saved([...buildingTask, { type: 'task-stuck', at, taskId: 'a' }]),
    'p'
  )
  expect(parsed.ok && parsed.state.tasks[0]).toMatchObject({ status: 'stuck' })
  expect(parsed.ok && parsed.state.tasks[0].stuckReason).toBeUndefined()
})
