import type { AgentKind, LIMIT_WINDOWS, LimitWindow } from '../../shared/types'
import { isRecord } from '../../shared/record'
import { messageOf } from '../../shared/errors'
import type { StopKind } from '../../shared/orchestrator/state'
import { codeOf } from '../errno'
import { usedPct, parseResetsAt } from './usage'

const WINDOW_KEYS = [
  ['five_hour', 'fiveHour'],
  ['seven_day', 'weekly']
] as const

export interface LiveRateLimit {
  window: (typeof LIMIT_WINDOWS)[number] | null
  status: 'allowed' | 'allowed_warning' | 'rejected' | 'unknown'
  windows: Partial<Record<(typeof LIMIT_WINDOWS)[number], LimitWindow>>
  resetsAt: string | null
}

export function parseClaudeRateLimit(meta: unknown): LiveRateLimit | null {
  if (!isRecord(meta)) return null
  const value = meta['_claude/rateLimit']
  if (!isRecord(value) || typeof value.status !== 'string') return null
  const status =
    value.status === 'allowed' || value.status === 'allowed_warning' || value.status === 'rejected'
      ? value.status
      : 'unknown'
  const window = WINDOW_KEYS.find(([key]) => key === value.rateLimitType)?.[1] ?? null
  const windows: LiveRateLimit['windows'] = {}
  if (isRecord(value.unifiedWindows)) {
    for (const [key, name] of WINDOW_KEYS) {
      const reading = value.unifiedWindows[key]
      if (!isRecord(reading)) continue
      const percent = usedPct(
        typeof reading.utilization === 'number' ? reading.utilization * 100 : null
      )
      if (percent !== null)
        windows[name] = { usedPct: percent, resetsAt: parseResetsAt(reading.resetsAt) }
    }
  }
  const resetsAt = (window && windows[window]?.resetsAt) ?? parseResetsAt(value.resetsAt)
  if (status === 'rejected' && window) windows[window] = { usedPct: 100, resetsAt }
  return { window, status, windows, resetsAt }
}

export type TurnErrorKind = 'exhausted' | 'auth' | 'connection' | 'incompleteTool' | 'other'

const FIELD_ERRORS: Record<
  Exclude<AgentKind, 'grok'>,
  { field: string; exhausted: string; auth: string; incompleteTool?: string; authRequired?: true }
> = {
  claude: {
    field: 'errorKind',
    exhausted: 'rate_limit',
    auth: 'authentication_failed',
    incompleteTool: 'incomplete_tool_call',
    authRequired: true
  },
  codex: { field: 'codexErrorInfo', exhausted: 'usageLimitExceeded', auth: 'unauthorized' }
}

// ACP's authRequired error. -32000 is JSON-RPC's generic server error, so the message must match too.
const AUTH_REQUIRED_CODE = -32000

function isAuthRequired(err: Record<string, unknown>): boolean {
  return (
    err.code === AUTH_REQUIRED_CODE &&
    typeof err.message === 'string' &&
    /^authentication required\b/i.test(err.message)
  )
}

const GROK_LIMIT = /\b(rate|usage) limit\b/i

// Provisional shape; `data` is never read so a path, line number or an MCP server's own 429 cannot pause.
function grokKind(err: Record<string, unknown>): TurnErrorKind {
  if (isAuthRequired(err)) return 'auth'
  return typeof err.message === 'string' && GROK_LIMIT.test(err.message) ? 'exhausted' : 'other'
}

const CONNECTION_ERROR =
  /network|connection|fetch failed|socket|ECONN|ENET|EHOST|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|getaddrinfo|\bDNS (?:lookup|resolution)\b|\b(?:can['’]t|cannot) reach (?:the )?(?:API|server|host)\b|timed? out|stream.*(closed|disconnect|interrupt|failed)/i

export function classifyTurnError(agent: AgentKind, err: unknown): TurnErrorKind {
  if (!isRecord(err)) return 'other'
  let kind: unknown
  if (agent === 'grok') {
    const classified = grokKind(err)
    if (classified !== 'other') return classified
  } else {
    const { field, exhausted, auth, incompleteTool, authRequired } = FIELD_ERRORS[agent]
    kind = isRecord(err.data) ? err.data[field] : undefined
    if (kind === exhausted) return 'exhausted'
    if (kind === auth || (authRequired && isAuthRequired(err))) return 'auth'
    if (incompleteTool !== undefined && kind === incompleteTool) return 'incompleteTool'
  }
  const details = isRecord(err.data) ? err.data.details : ''
  return CONNECTION_ERROR.test(
    [err.message, details, kind].filter((value) => typeof value === 'string').join(' ')
  )
    ? 'connection'
    : 'other'
}

// What kind of stop an error is. Any error shows a full disk or a lost network by its code or
// message; only an agent's own error says it ran out of its limit or needs signing in again.
export function stopKindOf(error: unknown, agent?: AgentKind): StopKind {
  const code = codeOf(error)
  if (code === 'ENOSPC') return 'no-room'
  if (CONNECTION_ERROR.test(`${code} ${messageOf(error)}`)) return 'connection'
  switch (agent && classifyTurnError(agent, error)) {
    case 'exhausted':
      return 'limit'
    case 'auth':
      return 'needs-author'
    case 'connection':
      return 'connection'
    default:
      return 'other'
  }
}

export function exhaustedErrorData(agent: AgentKind): Record<string, string> | undefined {
  if (agent === 'grok') return undefined
  const { field, exhausted } = FIELD_ERRORS[agent]
  return { [field]: exhausted }
}

// The notice must be the last line of the text, so a phrase quoted earlier in normal output does not count.
export function backgroundLimitError(agent: AgentKind, text: string | undefined): boolean {
  return (
    agent === 'claude' &&
    text !== undefined &&
    /(?:^|\n)[^\S\n]*you['’]ve hit your (?:5-hour|7-day|weekly|usage) limit\b[^\n]*$/i.test(
      text.trimEnd()
    )
  )
}
