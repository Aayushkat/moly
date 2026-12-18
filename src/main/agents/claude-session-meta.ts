import type { AcpMeta } from './acp-session'

// claude-agent-acp forwards a limit event as a usage update only after assistant usage in the same
// turn; the raw SDK message always arrives. The limit-event self-check probes this same meta.
export function claudeSessionMeta(options: object): AcpMeta {
  return { claudeCode: { options, emitRawSDKMessages: [{ type: 'rate_limit_event' }] } }
}
