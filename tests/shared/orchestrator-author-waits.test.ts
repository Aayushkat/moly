import { describe, expect, it } from 'vitest'
import { authorWaits } from '../../src/shared/orchestrator/author-waits'
import { newOrchestrator, type OrchestratorTask } from '../../src/shared/orchestrator/state'
import { TASK_PLAN } from '../fixtures/orchestrator'

const at = '2026-12-10T08:00:00.000Z'
const task = (id: string, patch: Partial<OrchestratorTask> = {}): OrchestratorTask => ({
  id,
  goalId: 'g',
  title: id,
  dependsOn: [],
  molyTaskId: id,
  step: 'ready',
  status: 'idle',
  waitsUntil: null,
  ...TASK_PLAN,
  ...patch
})

describe('authorWaits', () => {
  it('lists only open questions and unresolved stops, then ready and stuck tasks', () => {
    const state = newOrchestrator('p', [])
    const question = {
      id: 'q',
      taskId: 'question',
      text: 'Which?',
      options: [],
      suggested: null,
      askedAt: at,
      answer: null
    }
    state.questions = [
      question,
      {
        ...question,
        id: 'answered',
        answer: { text: 'A', by: 'timeout', at }
      }
    ]
    const stop = {
      id: 's',
      taskId: 'stop',
      text: 'Drops data',
      about: 'plan' as const,
      reason: 'deleting-data' as const,
      raisedAt: at,
      resolution: null
    }
    state.stops = [stop, { ...stop, id: 'resolved', resolution: { approved: false, at } }]
    state.tasks = [
      task('ready'),
      task('stuck', { status: 'stuck', stuckReason: 'Check could not run' })
    ]
    expect(authorWaits(state)).toEqual([
      { task: 'question', question: 'Which?' },
      { task: 'stop', stop: 'Drops data' },
      { task: 'ready', accept: 'merge on its own is off' },
      { task: 'stuck', stuck: 'Check could not run' }
    ])
  })

  it('names Accept reasons even with automatic merging, excluding tasks that can merge or are busy', () => {
    const state = newOrchestrator('p', [])
    state.settings.mergeOnItsOwn = true
    state.tasks = [
      task('automatic'),
      task('untested', { untested: true }),
      task('unchanged', { noChangeFound: { reason: 'Already done', at } }),
      ...(
        ['running', 'put-aside', 'needs-you', 'waits-connection', 'waits-until', 'queued'] as const
      ).map((status) => task(status, { status, untested: true })),
      task('merged', { step: 'merged', untested: true }),
      task('building', { step: 'building', untested: true })
    ]
    expect(authorWaits(state)).toEqual([
      { task: 'untested', accept: 'no tests checked it' },
      { task: 'unchanged', accept: 'nothing to merge; close it or send it back' }
    ])
    state.settings.autopilot = 'ask-me'
    expect(authorWaits(state)).toContainEqual({
      task: 'automatic',
      accept: 'merge on its own is off'
    })
  })

  it('uses the saved stuck reason before a merge failure, with a plain fallback', () => {
    const state = newOrchestrator('p', [])
    const patch = {
      status: 'stuck' as const,
      mergeAttempts: { count: 3, target: 'main', failure: 'conflict' as const }
    }
    state.tasks = [
      task('saved', { ...patch, stuckReason: 'Reviewer could not start' }),
      task('merge', patch),
      task('plain', { status: 'stuck' })
    ]
    expect(authorWaits(state)).toEqual([
      { task: 'saved', stuck: 'Reviewer could not start' },
      {
        task: 'merge',
        stuck: 'It did not merge after 3 tries. The last one: Merging into main hit a conflict'
      },
      { task: 'plain', stuck: 'stuck' }
    ])
  })

  it('avoids repeating an open stop with the same reason and keeps long entries short', () => {
    const state = newOrchestrator('p', [])
    const reason = 'Check failed. '.repeat(100)
    state.tasks = [task('t', { status: 'stuck', stuckReason: reason })]
    state.stops = [
      {
        id: 's',
        taskId: 't',
        text: reason,
        about: 'plan',
        reason: 'deleting-data',
        raisedAt: at,
        resolution: null
      }
    ]
    const waits = authorWaits(state)
    expect(waits).toHaveLength(1)
    expect(waits[0]).toMatchObject({ task: 't', stop: expect.stringMatching(/…$/u) })
    state.stops[0].text = 'Another reason'
    expect(authorWaits(state)).toHaveLength(2)
    state.stops[0].resolution = { approved: true, at }
    expect(authorWaits(state)).toHaveLength(1)
  })
})
