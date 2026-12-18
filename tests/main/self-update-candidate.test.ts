import { expect, it } from 'vitest'
import { parseEvent } from '../../src/main/orchestrator/schema'
import {
  tasksIn,
  updateCandidate,
  updateEvent,
  updateLogProjects,
  updateTrigger
} from '../../src/main/self-update/candidate'
import {
  newOrchestrator,
  type FullRun,
  type OrchestratorEvent,
  type OrchestratorState,
  type OrchestratorTask
} from '../../src/shared/orchestrator/state'
import { TASK_PLAN } from '../fixtures/orchestrator'

const RUNNING = 'a'.repeat(40)
const NEWER = 'b'.repeat(40)
const AT = '2026-11-18T09:00:00.000Z'

const last = (result: 'green' | 'red' | 'nothing-to-run', commit = NEWER): FullRun['last'] => ({
  result,
  commit,
  at: AT,
  failed: []
})

it('takes the commit of the last green run, and nothing else', () => {
  const candidate = (run: FullRun['last'], prepared: string[] = []): unknown =>
    updateCandidate({ last: run, running: RUNNING, prepared })
  expect(candidate(last('green'))).toEqual({ kind: 'prepare', commit: NEWER })
  expect(candidate(null)).toEqual({ kind: 'no-green-run' })
  expect(candidate(last('nothing-to-run'))).toEqual({
    kind: 'not-prepared',
    reason: 'nothing-to-run',
    commit: NEWER
  })
  expect(candidate(last('red'))).toEqual({
    kind: 'not-prepared',
    reason: 'red-run',
    commit: NEWER
  })
  expect(candidate(last('green', RUNNING))).toEqual({ kind: 'nothing-new' })
  expect(candidate(last('green'), [NEWER])).toEqual({ kind: 'nothing-new' })
})

it('looks again when the switch turns on or a run finishes while it is on', () => {
  const state = newOrchestrator('p', [])
  expect(updateTrigger(state)).toBe('off')
  state.settings.selfUpdate = true
  expect(updateTrigger(state)).toBe('no-run')
  state.fullRun.last = last('red')
  expect(updateTrigger(state)).toBe(AT)
})

it('logs the outcome as an event the orchestrator file keeps, with the last line of a failure', () => {
  const events = [
    updateEvent({ kind: 'ready', commit: NEWER }, AT),
    updateEvent({ kind: 'no-green-run' }, AT),
    updateEvent({ kind: 'not-prepared', reason: 'red-run', commit: NEWER }, AT),
    updateEvent(
      { kind: 'failed', commit: NEWER, step: 'package', output: 'building\nsigning failed\n\n' },
      AT
    ),
    updateEvent({ kind: 'error', commit: NEWER, message: 'x'.repeat(400) }, AT)
  ]
  expect(events.map(parseEvent)).toEqual(events)
  expect(events).toEqual([
    { type: 'update-prepared', commit: NEWER, at: AT },
    { type: 'update-no-green-run', at: AT },
    { type: 'update-not-prepared', commit: NEWER, reason: 'red-run', at: AT },
    {
      type: 'update-not-prepared',
      commit: NEWER,
      reason: 'package',
      detail: 'signing failed',
      at: AT
    },
    {
      type: 'update-not-prepared',
      commit: NEWER,
      reason: 'error',
      detail: `…${'x'.repeat(300)}`,
      at: AT
    }
  ])
})

it('counts the merged tasks whose merge or pull request landed among the commits, not the commits', () => {
  const task = (id: string, patch: Partial<OrchestratorTask>): OrchestratorTask => ({
    id,
    goalId: 'g',
    title: id,
    dependsOn: [],
    molyTaskId: null,
    step: 'merged',
    status: 'idle',
    waitsUntil: null,
    ...TASK_PLAN,
    ...patch
  })
  const merge = (commit: string): OrchestratorTask['merge'] => ({
    branch: 'b',
    target: 'main',
    before: 'x',
    commit,
    tip: 't',
    by: 'author'
  })
  const pull = (head: string): OrchestratorTask['pull'] => ({
    number: 1,
    url: 'u',
    target: 'main',
    head,
    pushedAt: AT,
    remarks: 0,
    by: 'author'
  })
  const tasks = [
    task('local', { merge: merge('m1') }),
    task('github', { pull: pull('p1') }),
    task('before', { merge: merge('old') }),
    task('found', {}),
    task('open', { step: 'ready', status: 'idle', pull: pull('p2') })
  ]
  expect(tasksIn(tasks, new Set(['m1', 'c1', 'c2', 'p1', 'p2']))).toBe(2)
})

it('logs installs and rollbacks in the projects that update Moly Lab, and parses what it logs', () => {
  const project = (id: string, selfUpdate: boolean, readOnly = false): OrchestratorState => {
    const state = newOrchestrator(id, [])
    return {
      ...state,
      ...(readOnly ? { readOnly: true } : {}),
      settings: { ...state.settings, selfUpdate }
    }
  }
  expect(
    updateLogProjects([
      project('own', true),
      project('other', false),
      project('locked', true, true)
    ])
  ).toEqual(['own'])
  const events: OrchestratorEvent[] = [
    { type: 'update-installed', commit: NEWER, at: AT },
    { type: 'update-rolled-back', commit: NEWER, reason: 'It did not open.', at: AT },
    { type: 'update-rolled-back', commit: NEWER, at: AT },
    { type: 'update-stuck', commit: NEWER, reason: 'disk full', at: AT }
  ]
  expect(events.map(parseEvent)).toEqual(events)
})
