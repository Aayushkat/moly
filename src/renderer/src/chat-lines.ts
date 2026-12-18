import type { ThreadMessageLike } from '@assistant-ui/react'

// A short timestamped line in a conversation that no one wrote, such as an engine event.
export interface ChatLine {
  id: string
  at: string
  text: string
  // The orchestrator's merge this line tells of, while it can still be undone.
  undoMerge?: UndoMergeRef
  // Whether the line tells of a task reaching main or getting stuck.
  outcome?: 'merged' | 'stuck'
  // The session this line came from, which it opens.
  sessionId?: string
}

export interface UndoMergeRef {
  projectId: string
  taskId: string
}

const startOf = (message: ThreadMessageLike): number | null => {
  const custom = message.metadata?.custom
  const at = custom && typeof custom.startedAt === 'string' ? Date.parse(custom.startedAt) : NaN
  return Number.isNaN(at) ? null : at
}

function lineMessage(line: ChatLine): ThreadMessageLike {
  return {
    id: `line:${line.id}`,
    role: 'system',
    content: [{ type: 'text', text: line.text }],
    metadata: {
      custom: {
        lineAt: line.at,
        ...(line.undoMerge ? { undoMerge: line.undoMerge } : {}),
        ...(line.outcome ? { lineOutcome: line.outcome } : {}),
        ...(line.sessionId ? { lineSessionId: line.sessionId } : {})
      }
    }
  }
}

// Lines go before the first message that started after them. A message with no start of its own,
// such as a prompt replayed from the agent's history, counts from the next one that has one.
export function interleaveLines(
  messages: ThreadMessageLike[],
  lines: readonly ChatLine[]
): ThreadMessageLike[] {
  if (lines.length === 0) return messages
  const sorted = lines.toSorted((a, b) => Date.parse(a.at) - Date.parse(b.at))
  const starts = messages.map(startOf)
  for (let index = starts.length - 2; index >= 0; index--) starts[index] ??= starts[index + 1]
  const result: ThreadMessageLike[] = []
  let next = 0
  messages.forEach((message, index) => {
    const start = starts[index]
    while (start !== null && next < sorted.length && Date.parse(sorted[next].at) <= start)
      result.push(lineMessage(sorted[next++]))
    result.push(message)
  })
  return [...result, ...sorted.slice(next).map(lineMessage)]
}
