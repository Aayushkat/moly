import { expect, it } from 'vitest'
import { deleteRefusal, resumeRefusal, retryRefusal } from '../../src/main/orchestrator/commands'
import { parseOrchestrator } from '../../src/main/orchestrator/schema'
import { reduceOrchestrator } from '../../src/shared/orchestrator/reducer'
import {
  newOrchestrator,
  type OrchestratorEvent,
  type OrchestratorState
} from '../../src/shared/orchestrator/state'
import { TASK_PLAN } from '../fixtures/orchestrator'

const at = '2026-12-04T09:00:00.000Z'
const now = new Date(at)

const heldBoard = (): OrchestratorState =>
  (
    [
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
      { type: 'goal-held', at, goalId: 'g' }
    ] satisfies OrchestratorEvent[]
  ).reduce(reduceOrchestrator, newOrchestrator('p', []))

it('keeps a held goal and its held task through the saved file, and resumes it after', () => {
  const parsed = parseOrchestrator(JSON.stringify(heldBoard()), 'p')
  if (!parsed.ok) throw new Error('the saved board did not load')
  expect(parsed.state.goals[0].heldAt).toBe(at)
  expect(parsed.state.tasks[0]).toMatchObject({ status: 'put-aside', putAside: 'held' })
  expect(parsed.state.log.at(-1)).toMatchObject({ type: 'goal-held', goalId: 'g' })
  const resumed = reduceOrchestrator(parsed.state, { type: 'goal-resumed', at, goalId: 'g' })
  const again = parseOrchestrator(JSON.stringify(resumed), 'p')
  expect(again.ok && again.state.goals[0].heldAt).toBeUndefined()
  expect(again.ok && again.state.log.at(-1)).toMatchObject({ type: 'goal-resumed' })
})

it('refuses to resume, delete or retry a task of a held goal on its own', () => {
  const held = heldBoard()
  const task = held.tasks[0]
  expect(resumeRefusal(task, now, held)).toContain('on hold with its goal')
  expect(deleteRefusal(task, now, held)).toContain('on hold with its goal')
  const stuck = { ...task, status: 'stuck' as const, putAside: undefined }
  expect(retryRefusal(stuck, now, held)).toContain('on hold with its goal')
  const resumed = reduceOrchestrator(held, { type: 'goal-resumed', at, goalId: 'g' })
  expect(retryRefusal(stuck, now, resumed)).toBeNull()
})
