import { FAILED_READ_RETRY_MS, USAGE_READ_INTERVAL_MS } from '../../shared/read-cadence'
import type { UsageResult } from './usage'

export const TRIPPED_POLL_MS = 3_600_000

// A provider's own retry time is honoured as given; zero or less carries no information.
export function nextReadDelayMs(o: {
  result: UsageResult
  failures: number
  intervalMs: number
}): number {
  const { result } = o
  if (result.ok) return o.intervalMs
  if (result.retryAfterMs && result.retryAfterMs > 0) return result.retryAfterMs
  return result.kind === 'refused'
    ? USAGE_READ_INTERVAL_MS
    : (FAILED_READ_RETRY_MS[o.failures - 1] ?? USAGE_READ_INTERVAL_MS)
}
