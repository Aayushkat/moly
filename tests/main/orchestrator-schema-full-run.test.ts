import { expect, it } from 'vitest'
import { parseOrchestrator } from '../../src/main/orchestrator/schema'
import { reduceOrchestrator } from '../../src/shared/orchestrator/reducer'
import {
  newOrchestrator,
  type GoalSource,
  type OrchestratorState
} from '../../src/shared/orchestrator/state'

const at = '2026-11-19T09:00:00.000Z'

function savedFixGoal(source: GoalSource): string {
  const state = reduceOrchestrator(newOrchestrator('p', []), {
    type: 'goal-added',
    at,
    goal: { id: 'g', text: 'Fix the tests', source, urgent: true }
  })
  return JSON.stringify(state)
}

it.each<GoalSource>([
  {
    kind: 'full-run',
    failure: { step: 'e2e', script: 'e2e', tests: ['[development] › e2e/a.spec.ts:12:3 › opens'] }
  },
  { kind: 'full-run', failure: { step: 'build', script: 'build' } },
  { kind: 'full-run', failure: { step: 'command', command: 'make check' } },
  { kind: 'full-run' }
])('keeps what a red run failed at through the saved file: %j', (source) => {
  const parsed = parseOrchestrator(savedFixGoal(source), 'p')
  expect(parsed.ok && parsed.state.goals[0].source).toEqual(source)
})

it("keeps each step's last measure through the saved file", () => {
  const state = reduceOrchestrator(newOrchestrator('p', []), {
    type: 'test-step-measured',
    at,
    key: 'command:make check',
    total: null,
    durationMs: 600_000
  })
  const parsed = parseOrchestrator(JSON.stringify(state), 'p')
  expect(parsed.ok && parsed.state.testHistory).toEqual([
    { key: 'command:make check', total: null, durationMs: 600_000 }
  ])
  expect(parsed.ok && parsed.state.log.at(-1)?.type).toBe('test-step-measured')
})

it('loads a file from before step history with none', () => {
  const old: Partial<OrchestratorState> = newOrchestrator('p', [])
  delete old.testHistory
  const parsed = parseOrchestrator(JSON.stringify(old), 'p')
  expect(parsed.ok && parsed.state.testHistory).toEqual([])
})
