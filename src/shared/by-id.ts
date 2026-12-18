import type { en } from '../renderer/src/strings/en'
import { LocalizedError } from './localized-error'

export function byId<T extends { id: string }>(
  items: T[],
  id: string,
  kind: keyof typeof en.errors.unknown
): T {
  const item = items.find((candidate) => candidate.id === id)
  if (!item) throw new LocalizedError(`errors.unknown.${kind}`, { id })
  return item
}
