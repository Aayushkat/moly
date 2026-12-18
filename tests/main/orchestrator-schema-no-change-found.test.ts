import { expect, it } from 'vitest'
import { parseOrchestrator } from '../../src/main/orchestrator/schema'
import { reduceOrchestrator } from '../../src/shared/orchestrator/reducer'
import { newOrchestrator, type OrchestratorEvent } from '../../src/shared/orchestrator/state'
import { TASK_PLAN } from '../fixtures/orchestrator'

const at = '2026-11-19T09:00:00.000Z'
const readyTask: OrchestratorEvent[] = [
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
  { type: 'task-started', at, taskId: 'a', molyTaskId: 'w' },
  { type: 'task-step-reached', at, taskId: 'a', step: 'ready' }
]

const saved = (events: OrchestratorEvent[]): string =>
  JSON.stringify(events.reduce(reduceOrchestrator, newOrchestrator('p', [])))

it("keeps a ready task's no-change wait and its event through the saved file", () => {
  const parsed = parseOrchestrator(
    saved([
      ...readyTask,
      { type: 'task-no-change-found', at, taskId: 'a', reason: 'It was already there' }
    ]),
    'p'
  )
  expect(parsed.ok && parsed.state.tasks[0].noChangeFound).toEqual({
    reason: 'It was already there',
    at
  })
  expect(parsed.ok && parsed.state.log.at(-1)?.type).toBe('task-no-change-found')
})

it('loads a ready task saved before the no-change wait existed', () => {
  const parsed = parseOrchestrator(saved(readyTask), 'p')
  expect(parsed.ok && parsed.state.tasks[0]).toMatchObject({ step: 'ready' })
  expect(parsed.ok && parsed.state.tasks[0].noChangeFound).toBeUndefined()
})
