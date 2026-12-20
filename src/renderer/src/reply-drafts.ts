import { isRecord } from '../../shared/record'
import { cardOpen } from './needs-you'

// What the author has typed into a Board card, by the card's key.
export type ReplyDrafts = Readonly<Record<string, string>>

// An empty text clears the draft.
export function withDraft(drafts: ReplyDrafts, key: string, text: string): ReplyDrafts {
  const kept = Object.entries(drafts).filter(([draftKey]) => draftKey !== key)
  return Object.fromEntries(text ? [...kept, [key, text]] : kept)
}

export function orchestratorQuestionDraftKey(id: string): string {
  return `orchestrator-question/${id}`
}

// A closed card takes its draft with it. null means orchestrators have not loaded yet.
export function openDrafts(
  drafts: ReplyDrafts,
  sessions: readonly { id: string; lastActiveAt: string }[],
  requestIds: ReadonlySet<string>,
  questionRefs: ReadonlyMap<string, string>,
  openQuestionIds: ReadonlySet<string> | null
): ReplyDrafts {
  const questionKeys = new Set([...(openQuestionIds ?? [])].map(orchestratorQuestionDraftKey))
  return Object.fromEntries(
    Object.entries(drafts).filter(([key]) =>
      key.startsWith(orchestratorQuestionDraftKey(''))
        ? openQuestionIds === null || questionKeys.has(key)
        : cardOpen(key, sessions, requestIds, questionRefs)
    )
  )
}

function parsed(raw: string | null): unknown {
  try {
    return raw === null ? null : JSON.parse(raw)
  } catch {
    return null
  }
}

// Stored drafts are read leniently: anything that is not a text draft is left out.
export function readDrafts(raw: string | null): ReplyDrafts {
  const value = parsed(raw)
  return isRecord(value)
    ? Object.fromEntries(
        Object.entries(value).filter(
          (entry): entry is [string, string] => typeof entry[1] === 'string'
        )
      )
    : {}
}

export function readKeys(raw: string | null): string[] {
  const value = parsed(raw)
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string')
    : []
}
