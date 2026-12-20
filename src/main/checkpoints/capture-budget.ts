import { t } from '../../renderer/src/strings/t'

export const CAPTURE_TIMEOUT_MS = 5_000
const SLOW_CAPTURES_BEFORE_PAUSE = 2
export const PAUSE_MS = 5 * 60_000

export interface Slowness {
  streak: number
  pausedUntil: number
}

// What a worktree's record becomes once a capture settles; undefined when nothing is held against it.
export function nextSlowness(
  current: Slowness | undefined,
  timedOut: boolean,
  now: number
): Slowness | undefined {
  if (!timedOut) return undefined
  const streak = (current?.streak ?? 0) + 1
  return streak >= SLOW_CAPTURES_BEFORE_PAUSE
    ? { streak: 0, pausedUntil: now + PAUSE_MS }
    : { streak, pausedUntil: current?.pausedUntil ?? 0 }
}

// Keeps a slow disk or a very large worktree from holding a prompt up: a capture gets
// CAPTURE_TIMEOUT_MS, and a worktree whose captures are slow several times in a row is left alone for
// PAUSE_MS.
export class CaptureBudget {
  private readonly slow = new Map<string, Slowness>()

  async run<T>(worktree: string, capture: (signal: AbortSignal) => Promise<T>): Promise<T> {
    if (Date.now() < (this.slow.get(worktree)?.pausedUntil ?? 0))
      throw new Error(
        t('checkpoint.paused', { count: SLOW_CAPTURES_BEFORE_PAUSE, minutes: PAUSE_MS / 60_000 })
      )
    const controller = new AbortController()
    let timedOut = false
    const timer = setTimeout(() => {
      timedOut = true
      controller.abort()
    }, CAPTURE_TIMEOUT_MS)
    try {
      return await capture(controller.signal)
    } catch (error) {
      if (!timedOut) throw error
      throw new Error(t('checkpoint.timedOut', { seconds: CAPTURE_TIMEOUT_MS / 1_000 }), {
        cause: error
      })
    } finally {
      clearTimeout(timer)
      const next = nextSlowness(this.slow.get(worktree), timedOut, Date.now())
      if (next) this.slow.set(worktree, next)
      else this.slow.delete(worktree)
    }
  }
}
