import { SESSION_EXPIRY_TICK_MS } from '../shared/sessions'

export function startSessionExpiry(
  expire: () => Promise<void>,
  report: (error: unknown) => void
): () => void {
  const check = (): void => {
    void expire().catch(report)
  }
  const timer = setInterval(check, SESSION_EXPIRY_TICK_MS)
  check()
  return () => clearInterval(timer)
}
