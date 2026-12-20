import type { AgentKind } from '../../shared/types'
import { MAX_TOOL_WAIT_SEC } from './molylab-mcp'

export interface Waiting {
  status: 'waiting'
  message: string
}

/**
 * Runs a request that waits for the author. The request is aborted after ttlMs. When the agent's
 * tool call would time out first, the call returns waiting at the cap and the final answer is
 * delivered to the session as a message instead.
 */
export function awaitAuthor<R>(o: {
  agent: AgentKind
  ttlMs: number
  abort: AbortController
  waitingMessage: string
  run(): Promise<R>
  lateAnswer(result: R): string
  deliver(text: string): Promise<void>
  settled(): void
}): Promise<R | Waiting> {
  const expiry = setTimeout(() => o.abort.abort(), o.ttlMs)
  expiry.unref()
  let returnedWaiting = false
  const cap = MAX_TOOL_WAIT_SEC[o.agent] * 1000
  const waiting = Promise.withResolvers<Waiting>()
  const timer =
    cap < o.ttlMs
      ? setTimeout(() => {
          returnedWaiting = true
          waiting.resolve({ status: 'waiting', message: o.waitingMessage })
        }, cap)
      : undefined
  timer?.unref()
  const outcome = o
    .run()
    .then(async (result) => {
      clearTimeout(timer)
      if (returnedWaiting) {
        try {
          await o.deliver(o.lateAnswer(result))
        } catch (error) {
          console.error(error)
        }
      }
      return result
    })
    .finally(() => {
      clearTimeout(expiry)
      clearTimeout(timer)
      o.settled()
    })
  return timer ? Promise.race([outcome, waiting.promise]) : outcome
}
