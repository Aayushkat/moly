import { expect, it } from 'vitest'
import { parseEvent, parseOrchestrator } from '../../src/main/orchestrator/schema'
import { reduceOrchestrator } from '../../src/shared/orchestrator/reducer'
import {
  newOrchestrator,
  STALL_REMEDIES,
  type OrchestratorEvent
} from '../../src/shared/orchestrator/state'
import { TASK_PLAN } from '../fixtures/orchestrator'

const at = '2026-11-16T09:00:00.000Z'
const events: OrchestratorEvent[] = [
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
  { type: 'task-stall-moved', at, taskId: 'a', action: 'remind-remarks', minutes: 20 },
  { type: 'queue-stopped', at, waiting: ['B'], stalled: ['A'] },
  { type: 'task-put-aside', at, taskId: 'a', reason: 'ask-why' }
]

it('keeps the stall events and a task put aside through the saved file', () => {
  const state = events.reduce(reduceOrchestrator, newOrchestrator('p', []))
  const parsed = parseOrchestrator(JSON.stringify(state), 'p')
  expect(parsed.ok && parsed.state.tasks[0].putAside).toEqual({ reason: 'ask-why' })
  expect(parsed.ok && parsed.state.tasks[0].putAsideAt).toBe(at)
  expect(parsed.ok && parsed.state.log.map(({ type }) => type).slice(-3)).toEqual([
    'task-stall-moved',
    'queue-stopped',
    'task-put-aside'
  ])
})

it.each(STALL_REMEDIES)('loads a task and stall events saved with reason %s', (reason) => {
  const saved: OrchestratorEvent[] = [
    ...events.slice(0, 3),
    { type: 'task-stall-moved', at, taskId: 'a', action: reason, minutes: 20 },
    { type: 'task-put-aside', at, taskId: 'a', reason }
  ]
  const state = saved.reduce(reduceOrchestrator, newOrchestrator('p', []))
  const parsed = parseOrchestrator(JSON.stringify(state), 'p')
  expect(parsed.ok).toBe(true)
  if (!parsed.ok) return
  expect(parsed.state.tasks[0].putAside).toEqual({ reason })
  expect(parsed.state.log.slice(-2)).toEqual(state.log.slice(-2))
})

it('loads a task saved before put-aside timestamps without inventing a time', () => {
  const state = events.reduce(reduceOrchestrator, newOrchestrator('p', []))
  delete state.tasks[0].putAsideAt
  const parsed = parseOrchestrator(JSON.stringify(state), 'p')
  expect(parsed.ok).toBe(true)
  if (!parsed.ok) return
  expect(parsed.state.tasks[0].putAside).toEqual({ reason: 'ask-why' })
  expect(parsed.state.tasks[0].putAsideAt).toBeUndefined()
})

it('refuses an invalid saved put-aside time', () => {
  const state = events.reduce(reduceOrchestrator, newOrchestrator('p', []))
  state.tasks[0].putAsideAt = 'yesterday'
  expect(parseOrchestrator(JSON.stringify(state), 'p').ok).toBe(false)
})

it('refuses a stall event with a remedy it does not know', () => {
  expect(parseEvent({ ...events[5], reason: 'shout' } as unknown as OrchestratorEvent)).toBeNull()
})

it('reads a saved summary without the reminder count, and keeps the keep through the file', () => {
  const more: OrchestratorEvent[] = [
    ...events,
    { type: 'aside-kept', at },
    {
      type: 'since-summarised',
      at,
      kind: 'morning',
      summary: {
        merged: [],
        landing: 'main',
        stuck: [],
        decidedByAgent: 0,
        goalsFinished: 1,
        needYou: 0,
        working: 0,
        asideForgotten: 2,
        leftoversRemoved: { 'ticket-closed': 0, 'in-main': 16 }
      }
    }
  ]
  const state = more.reduce(reduceOrchestrator, newOrchestrator('p', []))
  const saved = JSON.parse(JSON.stringify(state))
  delete saved.log.at(-1).summary.asideForgotten
  delete saved.log.at(-1).summary.leftoversRemoved
  delete saved.asideKeptAt
  const parsed = parseOrchestrator(JSON.stringify(saved), 'p')
  expect(parsed.ok && parsed.state.asideKeptAt).toBeNull()
  const summary = parsed.ok ? parsed.state.log.at(-1) : undefined
  expect(summary?.type === 'since-summarised' && summary.summary.asideForgotten).toBe(0)
  expect(summary?.type === 'since-summarised' && summary.summary.leftoversRemoved).toEqual({
    'ticket-closed': 0,
    'in-main': 0
  })
  const kept = parseOrchestrator(JSON.stringify(state), 'p')
  expect(kept.ok && kept.state.asideKeptAt).toBe(at)
})

it.each(['auto', 3, null] as const)(
  'keeps the project task limit %s through persistence',
  (tasksAtOnce) => {
    const state = newOrchestrator('p', [])
    state.settings.tasksAtOnce = tasksAtOnce
    const parsed = parseOrchestrator(JSON.stringify(state), 'p')
    expect(parsed.ok && parsed.state.settings.tasksAtOnce).toBe(tasksAtOnce)
  }
)
