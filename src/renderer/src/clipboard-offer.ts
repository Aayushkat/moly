import type { ClipboardImage } from '../../shared/types'

export interface ClipboardOffer extends ClipboardImage {
  bytes: Uint8Array
}

export interface OfferInput {
  peek: ClipboardImage | null
  chatOpen: boolean
  // Persisted image identities; each image is offered once across sessions and restarts.
  handled: readonly string[]
}

export function offerFor({ peek, chatOpen, handled }: OfferInput): ClipboardImage | null {
  if (!peek || !chatOpen || handled.includes(peek.key)) return null
  return peek
}

export function shouldCheckClipboard({
  focused,
  chatOpen,
  enabled
}: {
  focused: boolean
  chatOpen: boolean
  enabled: boolean
}): boolean {
  return focused && chatOpen && enabled
}
