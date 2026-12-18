export const MAX_RESIDENT_CHATS = 30

export function openChat(
  order: readonly string[],
  id: string
): { order: string[]; evicted: string[] } {
  const next = [...order.filter((entry) => entry !== id), id]
  const evicted = next.splice(0, Math.max(0, next.length - MAX_RESIDENT_CHATS))
  return { order: next, evicted }
}
