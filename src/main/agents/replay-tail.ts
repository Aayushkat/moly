import { textOf } from '../../shared/content'
import { isRecord } from '../../shared/record'
import type { ChatItem } from '../../shared/types'

// The saved chat is written at turn end, quit or dormancy, so the agent's history can be ahead of
// it. The last saved prompt, matched by occurrence, marks where the saved chat ends in the replay.
// A saved message turn keeps one text block per message and leaves out messages that rode along,
// while the agent got one joined prompt: prompts match on whitespace-free text, else on the saved
// blocks appearing in order. A turn the save caught unfinished takes the replay's items; later
// replayed turns follow. Recovered items take the saved turn's id, so merging a replay the chat
// already holds changes nothing.
export function mergeReplay(saved: readonly ChatItem[], replayed: readonly ChatItem[]): ChatItem[] {
  const keyOf = (item: Extract<ChatItem, { kind: 'user' }>): string =>
    item.content
      .filter((block) => block.type === 'text')
      .map((block) => block.text)
      .join('')
      .replace(/\s+/g, '')
  const lastAt = saved.findLastIndex((item) => item.kind === 'user')
  const last = saved[lastAt]
  if (last?.kind !== 'user') return [...saved]
  const key = keyOf(last)
  const occurrence = saved.filter((item) => item.kind === 'user' && keyOf(item) === key).length
  const findPrompt = (matches: (key: string) => boolean): number => {
    let seen = 0
    return replayed.findIndex(
      (item) => item.kind === 'user' && matches(keyOf(item)) && ++seen === occurrence
    )
  }
  let at = findPrompt((replayedKey) => replayedKey === key)
  if (at < 0) {
    const blocks = last.content
      .filter((block) => block.type === 'text')
      .map((block) => block.text.replace(/\s+/g, ''))
      .filter(Boolean)
    if (blocks.length > 0)
      at = findPrompt((replayedKey) => {
        let offset = 0
        return blocks.every((block) => {
          const found = replayedKey.indexOf(block, offset)
          if (found < 0) return false
          offset = found + block.length
          return true
        })
      })
  }
  if (at < 0) return [...saved]
  const turnId = replayed[at].turnId
  const rest = replayed.slice(at + 1).filter((item) => item.kind !== 'notice')
  const turnEnd = rest.findIndex((item) => item.turnId !== turnId)
  const later = rest.slice(turnEnd < 0 ? rest.length : turnEnd)
  // The replay closes its last turn itself; one still open when the chat was saved stays open.
  const savedReplies = saved
    .slice(lastAt + 1)
    .filter((item) => item.kind === 'agent' && item.turnId === last.turnId)
  let replyIndex = 0
  const sameTurn = rest
    .slice(0, rest.length - later.length)
    .filter((item) => later.length > 0 || item.kind !== 'turn-end')
    .map((item): ChatItem => {
      const recovered = { ...item, turnId: last.turnId }
      if (recovered.kind === 'tool') {
        const previous = saved.find((entry) => entry.kind === 'tool' && entry.id === recovered.id)
        if (previous?.kind === 'tool')
          recovered.input = replayInput(previous.input, recovered.input)
      }
      if (recovered.kind !== 'agent') return recovered
      const savedReply = savedReplies[replyIndex++]
      if (savedReply?.kind !== 'agent' || !savedReply.createdAt) return recovered
      const text = textOf(savedReply.content)
      return text && textOf(recovered.content).startsWith(text)
        ? { ...recovered, createdAt: savedReply.createdAt }
        : recovered
    })
  const finished = saved.some(
    (item, index) => index > lastAt && item.kind === 'turn-end' && item.turnId === last.turnId
  )
  if (finished) return [...saved, ...later]
  const inTurn = (item: ChatItem, index: number): boolean =>
    index > lastAt && item.kind !== 'notice' && item.turnId === last.turnId
  const held = saved.filter(inTurn)
  if (
    held.length === sameTurn.length &&
    held.every((item, i) => shape(item) === shape(sameTurn[i]))
  )
    return [...saved, ...later]
  const first = saved.findIndex(inTurn)
  const kept = saved.filter((item, index) => !inTurn(item, index))
  return first < 0
    ? [...saved, ...sameTurn, ...later]
    : [...kept.slice(0, first), ...sameTurn, ...kept.slice(first), ...later]
}

function replayInput(saved: unknown, replayed: unknown): unknown {
  if (replayed === undefined || replayed === null) return saved ?? replayed
  if (!isRecord(saved) || !isRecord(replayed)) return replayed
  return Object.fromEntries(
    Object.keys({ ...saved, ...replayed }).map((key) => [
      key,
      replayInput(saved[key], replayed[key])
    ])
  )
}

const IDENTITY_KEYS = new Set([
  'id',
  'turnId',
  'messageId',
  'startedAt',
  'completedAt',
  'createdAt',
  'durationMs'
])

function shape(item: ChatItem): string {
  return JSON.stringify(item, (key, value: unknown) => (IDENTITY_KEYS.has(key) ? undefined : value))
}
