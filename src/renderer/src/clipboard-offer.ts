import type { ClipboardImage } from '../../shared/types'

export interface ClipboardOffer extends ClipboardImage {
  bytes: Uint8Array
}

export interface OfferInput {
  peek: ClipboardImage | null
  chatOpen: boolean
  // Keys of the images offered so far this run; each image is offered once.
  handled: readonly string[]
}

export function offerFor({ peek, chatOpen, handled }: OfferInput): ClipboardImage | null {
  if (!peek || !chatOpen || handled.includes(peek.key)) return null
  return peek
}
