import { SKILL_CHECK_INTERVAL_MS, type SkillUpdateMode } from '../../shared/types'

export function scheduleSkillChecks(
  mode: () => Promise<SkillUpdateMode>,
  check: () => Promise<unknown>,
  onError: (error: unknown) => void
): { wake(): void; stop(): void } {
  let stopped = false
  let timer: ReturnType<typeof setTimeout> | undefined
  let last = 0
  let running = false
  function arm(delay: number): void {
    timer = setTimeout(() => void tick(), delay)
  }
  async function tick(): Promise<void> {
    if (stopped || running) return
    running = true
    try {
      if ((await mode()) !== 'off' && !stopped) {
        await check()
        last = Date.now()
      }
    } catch (error) {
      onError(error)
    } finally {
      running = false
      if (!stopped) arm(SKILL_CHECK_INTERVAL_MS)
    }
  }
  arm(0)
  return {
    wake() {
      if (stopped) return
      if (timer) clearTimeout(timer)
      arm(Math.max(0, SKILL_CHECK_INTERVAL_MS - (Date.now() - last)))
    },
    stop() {
      stopped = true
      if (timer) clearTimeout(timer)
    }
  }
}
