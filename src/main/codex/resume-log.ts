import { classifyTurnError } from '../limits/live-event'
import { rejectedEncryptedReasoning } from './resume-history'

function failureReason(error: unknown): string {
  if (error instanceof Error && error.cause !== undefined) return failureReason(error.cause)
  if (rejectedEncryptedReasoning(error)) return 'encrypted reasoning rejected'
  if (error instanceof SyntaxError) return 'invalid history JSON'
  const code = error !== null && typeof error === 'object' ? Reflect.get(error, 'code') : undefined
  if (typeof code === 'string' && /^E[A-Z]+$/.test(code)) return code
  return classifyTurnError('codex', error)
}

export function logCodexResume(outcome: string, reason: unknown): void {
  console.info(
    'Codex resume check:',
    outcome,
    typeof reason === 'string' ? reason : failureReason(reason)
  )
}
