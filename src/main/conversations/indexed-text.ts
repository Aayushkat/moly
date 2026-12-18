import { createHash } from 'node:crypto'
import type { ChatItem, TurnOrigin } from '../../shared/types'
import { textOf } from '../../shared/content'
import { withoutTaskRules } from '../finish/merge-policy'

export type Speaker = 'user' | 'agent'

export interface IndexedEntry {
  itemId: string
  speaker: Speaker
  text: string
  at: number | null
}

// An allow-list: a prompt from any other origin was written by Moly or by another session
// (spawn, continue, compact, handoff, transfer, wake and dev server messages) and may name accounts.
const PERSON_ORIGINS: ReadonlySet<TurnOrigin> = new Set(['user'])

export function indexedEntries(items: readonly ChatItem[]): IndexedEntry[] {
  return items
    .flatMap((item): IndexedEntry[] => {
      if (item.kind === 'agent')
        return [entry(item.id, 'agent', textOf(item.content), item.createdAt)]
      if (item.kind !== 'user' || item.context || (item.origin && !PERSON_ORIGINS.has(item.origin)))
        return []
      return [entry(item.id, 'user', withoutTaskRules(textOf(item.content)), item.createdAt)]
    })
    .filter(({ text }) => text)
}

function entry(itemId: string, speaker: Speaker, text: string, createdAt?: string): IndexedEntry {
  const at = Date.parse(createdAt ?? '')
  return { itemId, speaker, text: text.trim(), at: Number.isFinite(at) ? at : null }
}

// Every typed token is quoted, so FTS5 operators and punctuation never reach its query parser;
// the last token matches as a prefix while the person is still typing it.
export function matchExpression(typed: string): string | null {
  const tokens = typed.normalize('NFD').split(/\s+/).filter(Boolean)
  if (!tokens.length) return null
  return tokens
    .map((token, index) => {
      const quoted = `"${token.replaceAll('"', '""')}"`
      return index === tokens.length - 1 ? `${quoted}*` : quoted
    })
    .join(' ')
}

// A cursor carries the next offset and a digest of the query it pages, so it is refused on any other.
export function encodeCursor(offset: number, query: readonly unknown[]): string {
  return Buffer.from(`${offset}.${digest(query)}`).toString('base64url')
}

export function decodeCursor(cursor: string, query: readonly unknown[]): number | null {
  const [offsetText, key] = Buffer.from(cursor, 'base64url').toString('utf8').split('.')
  const offset = Number(offsetText)
  return key === digest(query) && Number.isSafeInteger(offset) && offset > 0 ? offset : null
}

function digest(query: readonly unknown[]): string {
  return createHash('sha256').update(JSON.stringify(query)).digest('base64url').slice(0, 16)
}
