import { expect, it } from 'vitest'
import { summaryLine } from '../../src/renderer/src/orchestrator-summary'
import {
  newOrchestrator,
  type GoalPlan,
  type OrchestratorGoal,
  type OrchestratorTask
} from '../../src/shared/orchestrator/state'
import { TASK_PLAN } from '../fixtures/orchestrator'

function task(id: string, overrides: Partial<OrchestratorTask>): OrchestratorTask {
  return {
    id,
    goalId: 'g',
    title: id,
    dependsOn: [],
    molyTaskId: null,
    step: 'building',
    status: 'running',
    waitsUntil: null,
    ...TASK_PLAN,
    ...overrides
  }
}

const goal = (id: string, plan: GoalPlan): OrchestratorGoal => ({
  id,
  text: id,
  source: { kind: 'words' },
  urgent: false,
  addedAt: '2026-11-16T09:00:00.000Z',
  plan
})

it('names the autopilot level and says nothing is at work before the first task', () => {
  expect(summaryLine(newOrchestrator('p', []))).toEqual({
    parts: ['Full autopilot', 'Nothing at work'],
    needYou: null
  })
})

it('counts tasks per step, the ready ones for the author and, apart, the ones that need the author', () => {
  const state = {
    ...newOrchestrator('p', []),
    tasks: [
      task('a', { step: 'planning', status: 'queued' }),
      task('b', {}),
      task('c', { status: 'needs-you' }),
      task('d', { step: 'checking' }),
      task('e', { step: 'ready', status: 'idle' }),
      task('f', { step: 'ready', status: 'idle' }),
      task('g', { step: 'merged', status: 'idle' }),
      task('h', { status: 'put-aside' })
    ]
  }
  state.settings = { ...state.settings, autopilot: 'ask-me' }
  expect(summaryLine(state)).toEqual({
    parts: ['Ask me', '1 planning', '1 building', '1 checking', '2 ready for you', '1 put aside'],
    needYou: '1 needs you'
  })
})

it('leaves out steps with no tasks, and ready tasks that merge on their own wait for nobody', () => {
  const state = {
    ...newOrchestrator('p', []),
    tasks: [
      task('a', { step: 'ready', status: 'idle' }),
      task('b', { status: 'needs-you' }),
      task('c', { step: 'checking', status: 'needs-you' }),
      task('d', { step: 'checking', status: 'stuck' })
    ]
  }
  state.settings = { ...state.settings, mergeOnItsOwn: true }
  expect(summaryLine(state)).toEqual({
    parts: ['Full autopilot', '1 ready'],
    needYou: '3 need you'
  })
  state.settings = { ...state.settings, autopilot: 'ask-me' }
  expect(summaryLine(state).parts).toContain('1 ready for you')
})

it('says nothing is at work once every task is in main or put aside', () => {
  const state = {
    ...newOrchestrator('p', []),
    tasks: [task('a', { step: 'merged', status: 'idle' }), task('b', { status: 'put-aside' })]
  }
  expect(summaryLine(state).parts).toEqual(['Full autopilot', 'Nothing at work', '1 put aside'])
})

it('counts a goal being planned as planning, a plan being checked, and a plan waiting for Approve as needing the author', () => {
  const state = {
    ...newOrchestrator('p', []),
    goals: [
      goal('a', { state: 'planning', plannerSessionId: 's' }),
      goal('b', { state: 'proposed', plannerSessionId: 's', tasks: [] }),
      goal('c', { state: 'checking', plannerSessionId: 's', tasks: [], priorItem: null })
    ]
  }
  expect(summaryLine(state)).toEqual({
    parts: ['Full autopilot', '1 planning', '1 plan being checked'],
    needYou: '1 needs you'
  })
})

it('says a ready task waits for the author in Ask me even with the merge switch on', () => {
  const orchestrator = newOrchestrator('p', [])
  const state = {
    ...orchestrator,
    settings: { ...orchestrator.settings, autopilot: 'ask-me' as const, mergeOnItsOwn: true },
    tasks: [task('a', { step: 'ready', status: 'idle' })]
  }
  expect(summaryLine(state).parts).toEqual(['Ask me', '1 ready for you'])
})

it('counts only the author’s put-aside tasks, including undone merges and older tasks', () => {
  const state = {
    ...newOrchestrator('p', []),
    tasks: [
      task('a', { status: 'put-aside', putAside: 'author' }),
      task('b', { status: 'put-aside', putAside: 'merge-undone' }),
      task('c', { status: 'put-aside' }),
      task('d', { status: 'put-aside', putAside: { reason: 'restart-checks' } }),
      task('e', { step: 'merged', status: 'put-aside', putAside: 'author' })
    ]
  }
  expect(summaryLine(state).parts).toEqual(['Full autopilot', 'Nothing at work', '3 put aside'])
})

it('counts goals on hold only as on hold, not their tasks or plans, and a dropped one not at all', () => {
  const state = {
    ...newOrchestrator('p', []),
    goals: [
      goal('g', { state: 'planned' }),
      { ...goal('held', { state: 'planned' }), heldAt: '2026-11-18T10:42:00Z' },
      {
        ...goal('later', { state: 'proposed', plannerSessionId: null, tasks: [] }),
        heldAt: '2026-11-18T10:43:00Z'
      },
      {
        ...goal('gone', { state: 'planned' }),
        heldAt: '2026-11-18T10:44:00Z',
        dropped: { at: '2026-11-18T11:00:00Z', reason: 'ticket-closed' as const, detail: 'Done' }
      }
    ],
    tasks: [
      task('a', {}),
      task('b', { goalId: 'held', status: 'put-aside', putAside: 'held' }),
      task('c', { goalId: 'held', step: 'planning', status: 'queued' }),
      task('d', { goalId: 'held', status: 'stuck' }),
      task('e', { goalId: 'held', status: 'put-aside', putAside: 'author' })
    ]
  }
  expect(summaryLine(state)).toEqual({
    parts: ['Full autopilot', '1 building', '2 on hold'],
    needYou: null
  })
})
