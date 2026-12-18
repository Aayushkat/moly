import { expect, it } from 'vitest'
import { parseOrchestrator } from '../../src/main/orchestrator/schema'
import { reduceOrchestrator } from '../../src/shared/orchestrator/reducer'
import {
  newOrchestrator,
  type OrchestratorEvent,
  type RoundFailure
} from '../../src/shared/orchestrator/state'
import { TASK_PLAN } from '../fixtures/orchestrator'

const at = '2026-11-20T09:00:00.000Z'
const testing: OrchestratorEvent[] = [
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
  { type: 'task-checking', at, taskId: 'a', phase: 'tests' }
]
const failure: RoundFailure = {
  failed: 1,
  total: 128,
  tests: ['tests/board.test.ts > board > reads a number']
}

const saved = (events: OrchestratorEvent[]): string =>
  JSON.stringify(events.reduce(reduceOrchestrator, newOrchestrator('p', [])))

it('keeps what a failed round failed on through the saved file, until the tests run again', () => {
  const failed: OrchestratorEvent[] = [
    ...testing,
    { type: 'task-round-failed', at, taskId: 'a', failure }
  ]
  const parsed = parseOrchestrator(saved(failed), 'p')
  expect(parsed.ok && parsed.state.tasks[0].check?.failure).toEqual(failure)
  expect(parsed.ok && parsed.state.log.at(-1)).toMatchObject({ failure })
  const again = parseOrchestrator(saved([...failed, testing[3]]), 'p')
  expect(again.ok && again.state.tasks[0].check).toMatchObject({ phase: 'tests' })
  expect(again.ok && again.state.tasks[0].check?.failure).toBeUndefined()
})

it('loads a round failed before rounds kept what they failed on', () => {
  const parsed = parseOrchestrator(
    saved([...testing, { type: 'task-round-failed', at, taskId: 'a' }]),
    'p'
  )
  expect(parsed.ok && parsed.state.tasks[0].check).toMatchObject({
    phase: 'fixing',
    failedRounds: 1
  })
  expect(parsed.ok && parsed.state.tasks[0].check?.failure).toBeUndefined()
})
