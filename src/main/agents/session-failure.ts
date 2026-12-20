import { RequestError } from '@agentclientprotocol/sdk'
import { airMeta, asRecord, type UpdateEnvelope } from './air'

// claude-agent-acp's typed failure. It names no error kind: that is rebuilt from the
// category, the actions and the title.
export interface SessionFailure {
  id: string
  category: string
  severity: string
  title: string
  actions: string[]
}

// Covers every prefix the Claude SDK marks a usage limit with. A quota failure without one is a billing
// hold, which switching accounts does not fix.
const USAGE_LIMIT_PREFIXES = [
  "You've hit your",
  "You've reached your",
  "You're out of usage credits",
  'Your org is out of usage',
  "Your seat type doesn't include usage",
  'Your usage allocation has been disabled by your admin',
  "Your group's usage limit is set to $0",
  'Fable 5 requires usage credits',
  "You're out of extra usage",
  "Your seat type doesn't include extra usage"
]

const INCOMPLETE_TOOL_TITLE = 'Claude ended the turn without returning results for tool calls'

export function sessionFailureOf(meta: unknown): SessionFailure | null {
  const failure = asRecord(airMeta(meta)?.sessionFailure)
  const { id, category, severity, title, actions } = failure ?? {}
  if (
    typeof id !== 'string' ||
    typeof category !== 'string' ||
    typeof severity !== 'string' ||
    typeof title !== 'string'
  )
    return null
  return {
    id,
    category,
    severity,
    title,
    actions: Array.isArray(actions)
      ? actions.filter((action): action is string => typeof action === 'string')
      : []
  }
}

function errorKindOf({ category, actions, title }: SessionFailure): string | undefined {
  switch (category) {
    case 'connection':
      return 'transport_lost'
    case 'limit':
      if (actions.includes('retry')) return 'rate_limit'
      if (actions.length > 0) return undefined
      return USAGE_LIMIT_PREFIXES.some((prefix) => title.startsWith(prefix))
        ? 'rate_limit'
        : 'billing_error'
    case 'service':
      return title.startsWith(INCOMPLETE_TOOL_TITLE) ? 'incomplete_tool_call' : undefined
    default:
      return undefined
  }
}

// The rejection Claude sends a client that has not declared typed failures.
export function failureError(failure: SessionFailure): RequestError {
  const errorKind = errorKindOf(failure)
  return RequestError.internalError(errorKind ? { errorKind } : undefined, failure.title)
}

// Without typed failures Claude streams a provider error's text as a reply. Failures that offer
// a new session (budget, turn limits, internal and connection errors) have no such reply.
export function failureReply(sessionId: string, failure: SessionFailure): UpdateEnvelope | null {
  if (failure.actions.includes('new_session')) return null
  return {
    sessionId,
    update: {
      sessionUpdate: 'agent_message_chunk',
      messageId: failure.id,
      content: { type: 'text', text: failure.title }
    }
  }
}

// On load Claude replays a past usage limit as a failure instead of the reply it was.
export function replayedFailureAsReply(envelope: UpdateEnvelope): UpdateEnvelope {
  const { update } = envelope
  if (update.sessionUpdate !== 'session_info_update') return envelope
  const failure = sessionFailureOf(update._meta)
  return (failure?.severity === 'error' && failureReply(envelope.sessionId, failure)) || envelope
}
