import { CODEX_RUN, OPUS_RUN } from '../../src/shared/orchestrator/builders'
import { describe, expect, it } from 'vitest'
import { explainTask, taskState } from '../../src/main/orchestrator/views'
import { reduceOrchestrator } from '../../src/shared/orchestrator/reducer'
import { newOrchestrator, type OrchestratorEvent } from '../../src/shared/orchestrator/state'
import { en } from '../../src/renderer/src/strings/en'
import { TASK_PLAN } from '../fixtures/orchestrator'

// Agents never hear about accounts, switching them, or the limits behind a wait.
const UNSPOKEN = /\b(accounts?|switch\w*|limits?|usage|quotas?|rate)\b/i

function strings(value: unknown, path: string): [string, string][] {
  if (typeof value === 'string') return [[path, value]]
  if (value && typeof value === 'object')
    return Object.entries(value).flatMap(([key, inner]) => strings(inner, `${path}.${key}`))
  return []
}

const agentFacing = [
  ...strings(en.orchestrator.agent, 'orchestrator.agent'),
  ['orchestrator.builderPrompt', en.orchestrator.builderPrompt],
  ['prompts.continue', en.prompts.continue],
  ['quickReplies.restoredAnswer', en.quickReplies.restoredAnswer]
] as const

describe('what agents hear about a task that waits', () => {
  it.each(agentFacing)('%s says nothing of accounts, switches or limits', (_, text) => {
    expect(text).not.toMatch(UNSPOKEN)
  })

  it('tells the orchestrator only the time a task held by a limit continues', () => {
    const at = new Date(2026, 10, 16, 10, 0).toISOString()
    const until = new Date(2026, 10, 16, 14, 0).toISOString()
    const events: OrchestratorEvent[] = [
      {
        type: 'goal-added',
        at,
        goal: { id: 'g', text: 'Export', source: { kind: 'words' }, urgent: false }
      },
      {
        type: 'tasks-planned',
        at,
        goalId: 'g',
        tasks: [{ id: 't', title: 'Export', dependsOn: [], ...TASK_PLAN }]
      },
      { type: 'task-started', at, taskId: 't', molyTaskId: 'm' },
      { type: 'task-waits', at, taskId: 't', until }
    ]
    const state = events.reduce(reduceOrchestrator, newOrchestrator('p', []))
    const now = new Date(2026, 10, 16, 11, 0)
    expect(taskState(state, state.tasks[0], now)).toBe('waits, continues at 14:00')
    const explained = explainTask(state, 't', 'export', now, (task) => task.builder)
    expect(explained.state).toBe('waits, continues at 14:00')
    expect(explained.history.map(({ what }) => what)).toContain('Waits, continues at 14:00')
  })

  it('tells the orchestrator only who builds a task Opus took over, not why', () => {
    const at = new Date(2026, 10, 16, 10, 0).toISOString()
    const events: OrchestratorEvent[] = [
      {
        type: 'goal-added',
        at,
        goal: { id: 'g', text: 'Export', source: { kind: 'words' }, urgent: false }
      },
      {
        type: 'tasks-planned',
        at,
        goalId: 'g',
        tasks: [{ id: 't', title: 'Export', dependsOn: [], ...TASK_PLAN, builder: CODEX_RUN }]
      },
      { type: 'task-builder-switched', at, taskId: 't', from: CODEX_RUN, to: OPUS_RUN },
      { type: 'task-started', at, taskId: 't', molyTaskId: 'm' }
    ]
    const state = events.reduce(reduceOrchestrator, newOrchestrator('p', []))
    const explained = explainTask(state, 't', 'export', new Date(at), (task) => task.builder)
    expect(explained.builder).toBe('Opus')
    const told = JSON.stringify(explained)
    expect(told).not.toMatch(UNSPOKEN)
    expect(told).not.toMatch(/codex/i)
  })
})
