import type { TaskStatus, TaskStep } from '../../shared/orchestrator/state'

export const QUIET_TURN_GAP_MS = 15 * 60_000
export const QUIET_CHECK_MS = 60_000

export interface QuietInputs {
  tasks: readonly { step: TaskStep; status: TaskStatus }[]
  // When each session last changed status, in ms since the epoch; a turn is one such change.
  lastActiveAt: readonly number[]
  // A session has a turn, a background command or a queued prompt right now.
  working: boolean
  // The author has typed something into the app that is not sent yet.
  draft: boolean
  now: number
}

// A task put aside or stuck does not hold the update back: it is not at work and would wait as long.
export function isQuiet({ tasks, lastActiveAt, working, draft, now }: QuietInputs): boolean {
  if (working || draft) return false
  if (
    tasks.some(
      (task) =>
        (task.step === 'building' || task.step === 'checking') &&
        task.status !== 'put-aside' &&
        task.status !== 'stuck'
    )
  )
    return false
  return lastActiveAt.every((at) => now - at >= QUIET_TURN_GAP_MS)
}

// Installs a ready update at a check that finds the app quiet; returns the stop function. The
// caller's ready() must turn false once an install is under way.
export function watchQuiet(d: {
  ready: () => boolean
  quiet: () => boolean
  install: () => void
}): () => void {
  const timer = setInterval(() => {
    if (d.ready() && d.quiet()) d.install()
  }, QUIET_CHECK_MS)
  return () => clearInterval(timer)
}
