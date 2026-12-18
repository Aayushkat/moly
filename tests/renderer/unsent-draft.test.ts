import { expect, it } from 'vitest'
import type { PinDraft } from '../../src/renderer/src/store'
import { hasUnsentDraft } from '../../src/renderer/src/unsent-draft'

const none = { drafts: {}, replyDrafts: {}, imageDrafts: {}, pinDrafts: {} }

it('sees a typed message, reply or pin note, or an attached image as unsent', () => {
  expect(hasUnsentDraft(none)).toBe(false)
  expect(hasUnsentDraft({ ...none, drafts: { s1: '  ' } })).toBe(false)
  expect(hasUnsentDraft({ ...none, drafts: { s1: 'hi' } })).toBe(true)
  expect(hasUnsentDraft({ ...none, replyDrafts: { c1: 'ok' } })).toBe(true)
  expect(
    hasUnsentDraft({ ...none, imageDrafts: { s1: [{ id: 'i', name: 'a', image: null }] } })
  ).toBe(true)
})

it('sees a pin note with text or with an image as unsent, and a blank one as not', () => {
  const pin = (draft: PinDraft): { pinDrafts: Record<string, Record<string, PinDraft>> } => ({
    pinDrafts: { s1: { p1: draft } }
  })
  const image = { id: 'i', name: 'a.png', image: { mimeType: 'image/png', data: 'x' } } as const
  expect(hasUnsentDraft({ ...none, ...pin({ note: 'look', images: [] }) })).toBe(true)
  expect(hasUnsentDraft({ ...none, ...pin({ note: ' ', images: [image] }) })).toBe(true)
  expect(hasUnsentDraft({ ...none, ...pin({ note: ' ', images: [] }) })).toBe(false)
})
