import type { SpaceIdentity } from '../../shared/types'

type CommitKey = 'commitName' | 'commitEmail'
export type CommitEdits = Partial<Record<CommitKey, string>>
type CommitChanges = Partial<Pick<SpaceIdentity, CommitKey>>

export const COMMIT_FIELDS = [
  ['commitName', 'name'],
  ['commitEmail', 'email']
] as const

// Only a field typed into that now differs from the space's value is saved to the space.
export function commitChanges(identity: SpaceIdentity, edits: CommitEdits): CommitChanges {
  const changes: CommitChanges = {}
  for (const [key] of COMMIT_FIELDS) {
    const text = edits[key]
    if (text === undefined) continue
    const next = text.trim() || null
    if (next !== identity[key]) changes[key] = next
  }
  return changes
}
