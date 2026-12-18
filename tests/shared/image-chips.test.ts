import { expect, it } from 'vitest'
import {
  chipSpans,
  editChips,
  insertChips,
  placingChips,
  pruneChips,
  remapChips,
  shiftChips,
  snapSelection,
  withoutChips,
  withoutImageChips
} from '../../src/shared/image-chips'

it('finds only chips that name an existing image', () => {
  expect(chipSpans('a [Image #1] b [Image #3] [Image #0] [Image #01]', 2)).toEqual([
    { start: 2, end: 12, number: 1 }
  ])
})

it('only the first chip of an image places it', () => {
  expect(placingChips('[Image #1] [Image #1] [Image #2]', 2).map((span) => span.number)).toEqual([
    1, 2
  ])
})

it('inserts chips at the selection with one space around them and returns the caret', () => {
  expect(insertChips('see now', { start: 3, end: 3 }, 2, 2)).toEqual({
    text: 'see [Image #2] [Image #3] now',
    caret: 25
  })
  expect(insertChips('', { start: 0, end: 0 }, 1, 1)).toEqual({ text: '[Image #1] ', caret: 11 })
})

it('shifts and remaps chips without touching other text', () => {
  expect(shiftChips('[Image #1] and [Image #2] [Image #9]', 3, 2)).toBe(
    '[Image #4] and [Image #5] [Image #9]'
  )
  expect(remapChips('[Image #1] [Image #2]', 2, new Map([[2, 1]]))).toBe('[Image #1] [Image #1]')
})

it('removes every chip of one image', () => {
  expect(withoutChips('a [Image #1] b [Image #2] c [Image #1]', 1)).toBe('a  b [Image #2] c ')
})

it('a deleted chip takes its image and the rest are renumbered in order', () => {
  expect(pruneChips('[Image #3] x [Image #1]', ['a', 'b', 'c'])).toEqual({
    text: '[Image #2] x [Image #1]',
    items: ['a', 'c']
  })
  expect(pruneChips('[Image #1]', ['a'])).toEqual({ text: '[Image #1]', items: ['a'] })
})

it('text saved before images had chips keeps all its images when edited', () => {
  expect(editChips('look', 'look closely', ['a', 'b'])).toEqual({
    text: 'look closely',
    items: ['a', 'b']
  })
  expect(editChips('[Image #1] [Image #2]', '[Image #2]', ['a', 'b'])).toEqual({
    text: '[Image #1]',
    items: ['b']
  })
})

it('a selection never starts or ends inside a chip', () => {
  const spans = [{ start: 4, end: 14, number: 1 }]
  expect(snapSelection(spans, { start: 8, end: 8 }, 3)).toEqual({ start: 14, end: 14 })
  expect(snapSelection(spans, { start: 8, end: 8 }, 12)).toEqual({ start: 4, end: 4 })
  expect(snapSelection(spans, { start: 6, end: 20 }, 0)).toEqual({ start: 4, end: 20 })
  expect(snapSelection(spans, { start: 2, end: 2 }, 0)).toEqual({ start: 2, end: 2 })
})

it('removes chip tokens without changing other text or whitespace', () => {
  expect(withoutImageChips('a [Image #1] b [Image #99] [Image #01]')).toBe('a  b  [Image #01]')
})
