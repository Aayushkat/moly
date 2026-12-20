import type { AgentKind, ProviderRetry } from '../../shared/types'
import { asRecord } from './air'
import { sessionFailureOf } from './session-failure'

type RetryNotice = Omit<ProviderRetry, 'since'>

const ATTEMPT = /\b(\d+)\s*\/\s*(\d+)\b/

// The status behind a codexErrorInfo: a bare name, or `{ name: { httpStatusCode } }`.
function infoOf(info: unknown): { name?: string; status?: number } {
  if (typeof info === 'string') return { name: info }
  const entry = Object.entries(asRecord(info) ?? {})[0]
  if (!entry) return {}
  const status = asRecord(entry[1])?.httpStatusCode
  return { name: entry[0], status: typeof status === 'number' ? status : undefined }
}

function kindOf(
  name: string | undefined,
  status: number | undefined,
  message: string
): ProviderRetry['kind'] {
  if (status === 429 || name === 'usageLimitExceeded' || /\b429\b/.test(message))
    return 'rate_limited'
  if (name === 'serverOverloaded' || status === 503 || status === 529) return 'busy'
  return 'reconnecting'
}

const CLAUDE_KINDS = new Map<string, ProviderRetry['kind']>([
  ['limit', 'rate_limited'],
  ['service', 'busy'],
  ['connection', 'reconnecting']
])

const CLAUDE_ATTEMPT = /\battempt (\d+) of (\d+)\b/

// The wording of a retry message is not a contract: a count that cannot be read is left out.
function notice(kind: ProviderRetry['kind'], counts: RegExpExecArray | null): RetryNotice {
  const attempt = Number(counts?.[1])
  const maxAttempts = Number(counts?.[2])
  return attempt >= 1 && maxAttempts >= attempt ? { kind, attempt, maxAttempts } : { kind }
}

function codexRetry(meta: unknown): RetryNotice | null {
  const error = asRecord(asRecord(asRecord(meta)?.codex)?.error)
  if (error?.willRetry !== true) return null
  const message = typeof error.message === 'string' ? error.message : ''
  const { name, status } = infoOf(error.codexErrorInfo)
  return notice(kindOf(name, status, message), ATTEMPT.exec(message))
}

// Claude says a retry with a warning; an error-level failure ends the turn instead.
function claudeRetry(meta: unknown): RetryNotice | null {
  const failure = sessionFailureOf(meta)
  const kind = failure?.severity === 'warning' ? CLAUDE_KINDS.get(failure.category) : undefined
  return failure && kind ? notice(kind, CLAUDE_ATTEMPT.exec(failure.title)) : null
}

export function retryNoticeOf(agent: AgentKind, meta: unknown): RetryNotice | null {
  if (agent === 'codex') return codexRetry(meta)
  return agent === 'claude' ? claudeRetry(meta) : null
}
