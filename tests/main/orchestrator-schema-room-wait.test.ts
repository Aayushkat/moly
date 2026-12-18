import { expect, it } from 'vitest'
import { parseOrchestrator } from '../../src/main/orchestrator/schema'
import { reduceOrchestrator } from '../../src/shared/orchestrator/reducer'
import {
  newOrchestrator,
  type OrchestratorEvent,
  type OrchestratorState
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

const state = (events: OrchestratorEvent[]): OrchestratorState =>
  events.reduce(reduceOrchestrator, newOrchestrator('p', []))

it('keeps what the machine is short of while a task waits for room', () => {
  const parsed = parseOrchestrator(
    JSON.stringify(
      state([...testing, { type: 'task-room-wait', at, taskId: 'a', hold: 'memory' }])
    ),
    'p'
  )
  expect(parsed.ok && parsed.state.tasks[0].check?.waitsForRoom).toBe('memory')
})

it('loads a board saved while a task waited for room as the machine being busy', () => {
  const saved = JSON.parse(
    JSON.stringify(state([...testing, { type: 'task-room-wait', at, taskId: 'a', hold: 'load' }]))
  )
  saved.tasks[0].check.waitsForRoom = true
  saved.log.at(-1).waits = true
  delete saved.log.at(-1).hold
  const parsed = parseOrchestrator(JSON.stringify(saved), 'p')
  expect(parsed.ok && parsed.state.tasks[0].check?.waitsForRoom).toBe('load')
  expect(parsed.ok && parsed.state.log.at(-1)).toMatchObject({
    type: 'task-room-wait',
    hold: 'load'
  })
})
