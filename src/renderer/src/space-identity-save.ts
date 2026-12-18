import { useState } from 'react'
import type { AppState, SpaceIdentity } from '../../shared/types'
import { errorMessage } from './format'
import { useMoly } from './store'

type IdentityChange = (identity: SpaceIdentity) => SpaceIdentity

const queues = new Map<string, Promise<void>>()
// What the last save returned, and the store state at its reply; any state the store gets later
// was sent after the save and already holds it.
const lastSaved = new Map<string, { identity: SpaceIdentity; seen: AppState | null }>()

// Until the store holds a newer state, the last save's own answer is the latest identity; the
// state broadcast may arrive after the save's reply.
function latestIdentity(spaceId: string): SpaceIdentity | undefined {
  const current = useMoly.getState().state
  const saved = lastSaved.get(spaceId)
  return saved && saved.seen === current
    ? saved.identity
    : current?.spaces.find(({ id }) => id === spaceId)?.identity
}

// Saves to one space run in order, each applied to the latest identity, so quick changes from
// any settings group never undo each other.
function saveSpaceIdentity(spaceId: string, change: IdentityChange): Promise<void> {
  const saved = (queues.get(spaceId) ?? Promise.resolve()).then(async () => {
    const identity = latestIdentity(spaceId)
    if (!identity) return
    const state = await window.moly.updateSpaceIdentity(spaceId, change(identity))
    const returned = state.spaces.find(({ id }) => id === spaceId)?.identity
    if (returned) lastSaved.set(spaceId, { identity: returned, seen: useMoly.getState().state })
  })
  const settled = saved.catch(() => {})
  queues.set(spaceId, settled)
  void settled.then(() => {
    if (queues.get(spaceId) === settled) queues.delete(spaceId)
  })
  return saved
}

// Each field keeps its own refusal until that field is saved again.
export function useSpaceIdentitySave<Field extends string>(
  spaceId: string
): {
  save: (field: Field, change: IdentityChange) => void
  fail: (field: Field, message: string) => void
  errors: [Field, string][]
} {
  const [errors, setErrors] = useState<[Field, string][]>([])
  const set = (field: Field, message: string | null): void =>
    setErrors((current) => [
      ...current.filter(([other]) => other !== field),
      ...(message === null ? [] : [[field, message] satisfies [Field, string]])
    ])
  const save = (field: Field, change: IdentityChange): void => {
    set(field, null)
    saveSpaceIdentity(spaceId, change).catch((failure: unknown) =>
      set(field, errorMessage(failure))
    )
  }
  return {
    save,
    fail: (field, message) => set(field, message),
    errors
  }
}
