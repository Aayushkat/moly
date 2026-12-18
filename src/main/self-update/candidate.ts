import type {
  FullRun,
  OrchestratorEvent,
  OrchestratorState,
  OrchestratorTask,
  UpdateStep
} from '../../shared/orchestrator/state'
import { splitLines } from '../../shared/lines'

export type Candidate =
  | { kind: 'prepare'; commit: string }
  | { kind: 'no-green-run' }
  | { kind: 'not-prepared'; reason: 'red-run' | 'nothing-to-run'; commit: string }
  // The running app or an update already prepared has the commit: nothing to do or to log.
  | { kind: 'nothing-new' }

// The update comes only from a finished green batch run; the updater never runs tests itself.
// Whether the commit is newer than the running app is git's to say; equal commits stop here.
export function updateCandidate(o: {
  last: FullRun['last']
  running: string
  prepared: readonly string[]
}): Candidate {
  const { last } = o
  if (!last) return { kind: 'no-green-run' }
  if (last.result === 'red') return { kind: 'not-prepared', reason: 'red-run', commit: last.commit }
  if (last.result === 'nothing-to-run')
    return { kind: 'not-prepared', reason: 'nothing-to-run', commit: last.commit }
  if (last.commit === o.running || o.prepared.includes(last.commit)) return { kind: 'nothing-new' }
  return { kind: 'prepare', commit: last.commit }
}

// What makes the updater look again: the switch turned on, or a batch run finished while it is on.
// 'off' while the switch is off.
export function updateTrigger(state: OrchestratorState): string {
  if (!state.settings.selfUpdate) return 'off'
  return state.fullRun.last?.at ?? 'no-run'
}

// The merged tasks among the commits an update brings, each counted once by the commit that took
// it into main: its local merge, or the last commit Moly pushed to its pull request.
export function tasksIn(tasks: readonly OrchestratorTask[], commits: ReadonlySet<string>): number {
  return tasks.filter((task) => {
    const landed = task.merge?.commit ?? task.pull?.head
    return task.step === 'merged' && landed !== undefined && commits.has(landed)
  }).length
}

export type Preparation =
  | { kind: 'ready'; commit: string }
  | { kind: 'failed'; commit: string; step: UpdateStep; output: string }

export type UpdateOutcome =
  | Preparation
  | Extract<Candidate, { kind: 'no-green-run' | 'not-prepared' }>
  | { kind: 'error'; commit: string; message: string }

const DETAIL_LENGTH = 300

export function updateEvent(outcome: UpdateOutcome, at: string): OrchestratorEvent {
  switch (outcome.kind) {
    case 'ready':
      return { type: 'update-prepared', commit: outcome.commit, at }
    case 'no-green-run':
      return { type: 'update-no-green-run', at }
    case 'not-prepared':
      return { type: 'update-not-prepared', commit: outcome.commit, reason: outcome.reason, at }
    case 'error':
      return notPrepared(outcome.commit, 'error', outcome.message, at)
    case 'failed':
      return notPrepared(outcome.commit, outcome.step, outcome.output, at)
  }
}

function notPrepared(
  commit: string,
  reason: UpdateStep | 'error',
  output: string,
  at: string
): OrchestratorEvent {
  const detail = lastLine(output)
  return { type: 'update-not-prepared', commit, reason, ...(detail ? { detail } : {}), at }
}

function lastLine(output: string): string {
  const line = splitLines(output).findLast((each) => each.trim() !== '') ?? ''
  const trimmed = line.trim()
  return trimmed.length > DETAIL_LENGTH ? `…${trimmed.slice(-DETAIL_LENGTH)}` : trimmed
}

// The projects whose orchestrator log records installs and rollbacks: the ones Moly Lab updates
// itself from, as only Moly Lab's own project can turn the switch on.
export function updateLogProjects(states: readonly OrchestratorState[]): string[] {
  return states
    .filter(({ settings, readOnly }) => settings.selfUpdate && !readOnly)
    .map(({ projectId }) => projectId)
}
