import type { ExitKind, StopProblem } from '../soft-restart'

// The commit to install as the app leaves, or null. A system shutdown must not start an app; a
// save that reported problems must not be copied as the state to go back to; a commit whose helper
// did not start is not tried again in the same run.
export function installOnExit(o: {
  kind: ExitKind
  ready: string | null
  failed: string | null
  problems: readonly StopProblem[]
}): string | null {
  if (o.kind === 'shutdown' || o.problems.length > 0 || o.ready === o.failed) return null
  return o.ready
}
