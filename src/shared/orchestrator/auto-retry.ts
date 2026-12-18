import { outOfRounds } from './checking'
import type { AutoRetryCause, OrchestratorTask, StopKind, TaskStop } from './state'

export const MAX_AUTO_TRIES = 2
export const AUTO_RETRY_WAIT_MS = 30 * 60_000

export interface AutoRetryInput {
  kind: StopKind
  // Automatic tries made since the author last retried by hand.
  tries: number
  // Whether main has a new commit since the task stopped.
  mainMoved: boolean
  stoppedAt: string
  now: string
  // Whether Moly already knows the cause is gone: connection back, limit reset, room free.
  causeCleared: boolean
}

export type AutoRetryDecision =
  | { kind: 'retry-now'; cause: AutoRetryCause }
  | { kind: 'retry-at'; at: string }
  | { kind: 'when-main-moves' }
  | { kind: 'wait-for-author' }

// What each stop waits for before it may try again by itself. 'other' waits for the author on
// purpose: a stop nobody classified may be the task's own failure, and a blind retry only repeats it.
const STOP_WAITS_FOR: Record<StopKind, 'main' | 'time' | 'author'> = {
  'tests-failed': 'main',
  'check-could-not-run': 'main',
  connection: 'time',
  limit: 'time',
  'no-room': 'time',
  'needs-author': 'author',
  other: 'author'
}

export function autoRetryDecision(input: AutoRetryInput): AutoRetryDecision {
  if (input.tries >= MAX_AUTO_TRIES) return { kind: 'wait-for-author' }
  switch (STOP_WAITS_FOR[input.kind]) {
    case 'main':
      return input.mainMoved
        ? { kind: 'retry-now', cause: 'main-moved' }
        : { kind: 'when-main-moves' }
    case 'time':
      return afterWaiting(input)
    case 'author':
      return { kind: 'wait-for-author' }
  }
}

// Stops whose cause may be gone once main has a new commit.
export function waitsForMain(kind: StopKind): boolean {
  return STOP_WAITS_FOR[kind] === 'main'
}

export type StuckRetryStep = { kind: 'note-main' } | AutoRetryDecision

// What the stall watch does with a stuck task this round. main: main's tip read this round, '' when
// it could not be read. A stop that waits for main notes its tip first, so only a later commit
// counts as main moving.
export function stuckRetryStep(
  { stop, autoTries }: Pick<OrchestratorTask, 'autoTries'> & { stop: TaskStop },
  main: string,
  now: string,
  causeCleared: boolean
): StuckRetryStep {
  const onMain = waitsForMain(stop.kind)
  if (onMain && main && stop.main === undefined) return { kind: 'note-main' }
  return autoRetryDecision({
    kind: stop.kind,
    tries: autoTries ?? 0,
    mainMoved: onMain && main !== '' && stop.main !== undefined && stop.main !== main,
    stoppedAt: stop.at,
    now,
    causeCleared
  })
}

function afterWaiting({ causeCleared, stoppedAt, now }: AutoRetryInput): AutoRetryDecision {
  if (causeCleared) return { kind: 'retry-now', cause: 'cleared' }
  const retryAt = Date.parse(stoppedAt) + AUTO_RETRY_WAIT_MS
  if (Date.parse(now) >= retryAt) return { kind: 'retry-now', cause: 'waited' }
  return { kind: 'retry-at', at: new Date(retryAt).toISOString() }
}

type NextAutoTry = Exclude<AutoRetryDecision, { kind: 'wait-for-author' }>

// What a stuck task waits for before it tries again by itself; null when it waits for the author.
// Only a task stuck before stops were kept lacks a stop time, and it never stopped on a wait.
export function nextAutoTry(task: OrchestratorTask, now: string): NextAutoTry | null {
  if (task.status !== 'stuck') return null
  const decision = autoRetryDecision({
    kind: taskStop(task).kind,
    tries: task.autoTries ?? 0,
    mainMoved: false,
    stoppedAt: task.stop?.at ?? now,
    now,
    causeCleared: false
  })
  return decision.kind === 'wait-for-author' ? null : decision
}

// A task stuck before stops were kept has none: out of rounds it stopped on its tests, and when is
// not known.
export function taskStop({ stop, check }: OrchestratorTask): TaskStop | { kind: StopKind } {
  if (stop) return stop
  return { kind: check && outOfRounds(check) ? 'tests-failed' : 'other' }
}
