import type { PendingPrompt } from './types'

export function isGoalCommand(text: string): boolean {
  return /^\/goal(?:\s|$)/i.test(text.trim())
}

// The beforeId (null: last) that puts a user entry in the place of another one: ahead of it when
// moving up, behind it when moving down. undefined when either is no user entry or they are one.
export function placeOver(
  prompts: PendingPrompt[],
  id: string,
  overId: string
): string | null | undefined {
  const users = prompts.filter((prompt) => prompt.origin === 'user')
  const from = users.findIndex((prompt) => prompt.id === id)
  const to = users.findIndex((prompt) => prompt.id === overId)
  if (from < 0 || to < 0 || from === to) return undefined
  return from > to ? overId : (users[to + 1]?.id ?? null)
}
