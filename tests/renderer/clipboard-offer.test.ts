import { expect, it } from 'vitest'
import { offerFor, shouldCheckClipboard } from '../../src/renderer/src/clipboard-offer'

const image = { key: 'k1', width: 800, height: 600 }

it('offers a new image while a chat is open', () => {
  expect(offerFor({ peek: image, chatOpen: true, handled: [] })).toEqual(image)
})

it('does not offer the same image again', () => {
  expect(offerFor({ peek: image, chatOpen: true, handled: ['k1'] })).toBeNull()
})

it('offers nothing for text only or an empty clipboard, which both peek as no image', () => {
  expect(offerFor({ peek: null, chatOpen: true, handled: [] })).toBeNull()
})

it('offers nothing while no chat is open', () => {
  expect(offerFor({ peek: image, chatOpen: false, handled: [] })).toBeNull()
})

it.each([
  [true, true, true, true],
  [false, true, true, false],
  [true, false, true, false],
  [true, true, false, false]
])(
  'checks only while focused with an open chat and enabled: %s %s %s',
  (focused, chatOpen, enabled, expected) => {
    expect(shouldCheckClipboard({ focused, chatOpen, enabled })).toBe(expected)
  }
)
