import type { DaySummary } from '../../shared/orchestrator/state'

// The past days to read from the archive: those whose block is open and that were never read, or
// were read when the archive held fewer of their events. A day being read or that failed waits
// until its block is folded.
export function daysToRead(
  summaries: readonly DaySummary[],
  openFolds: ReadonlySet<string>,
  read: Readonly<Record<string, number>>,
  tried: ReadonlySet<string>
): string[] {
  return summaries
    .filter(
      ({ day, events }) =>
        openFolds.has(`fold:${day}`) && !tried.has(day) && (read[day] ?? -1) < events
    )
    .map(({ day }) => day)
}
