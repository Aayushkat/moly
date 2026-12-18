import type { AnyMessage, SessionUpdate } from '@agentclientprotocol/sdk'
import { isAirKind, asRecord } from './air'

export const AIR_NOTIFICATION = '_moly/air-update'

const STANDARD_KINDS = {
  user_message_chunk: true,
  agent_message_chunk: true,
  agent_thought_chunk: true,
  tool_call: true,
  tool_call_update: true,
  plan: true,
  available_commands_update: true,
  current_mode_update: true,
  config_option_update: true,
  session_info_update: true,
  usage_update: true,
  notice: true,
  compaction_update: true,
  compaction_summary_chunk: true
} satisfies Record<SessionUpdate['sessionUpdate'], true>

// The SDK validates session/update against a closed union before any handler runs;
// AIR kinds stay on the same SDK queue so wire order holds.
export function airMessages(): TransformStream<AnyMessage, AnyMessage> {
  return new TransformStream({
    transform(message, controller) {
      // Only sessions that ask for emitRawSDKMessages receive this; it is mapped onto the
      // `_claude/rateLimit` metadata the limit service and the limit probe read.
      if ('method' in message && message.method === '_claude/sdkMessage') {
        const params = asRecord(message.params)
        const sdkMessage = asRecord(params?.message)
        if (
          typeof params?.sessionId === 'string' &&
          sdkMessage?.type === 'rate_limit_event' &&
          asRecord(sdkMessage.rate_limit_info)
        ) {
          controller.enqueue({
            jsonrpc: '2.0',
            method: 'session/update',
            params: {
              sessionId: params.sessionId,
              update: {
                sessionUpdate: 'session_info_update',
                _meta: { '_claude/rateLimit': sdkMessage.rate_limit_info }
              }
            }
          })
          return
        }
      }
      if ('method' in message && message.method === 'session/update') {
        const kind = asRecord(asRecord(message.params)?.update)?.sessionUpdate
        if (isAirKind(kind)) {
          controller.enqueue({ ...message, method: AIR_NOTIFICATION })
          return
        }
        if (typeof kind === 'string' && !Object.hasOwn(STANDARD_KINDS, kind)) return
      }
      controller.enqueue(message)
    }
  })
}
