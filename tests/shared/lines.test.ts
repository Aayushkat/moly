import { expect, it } from 'vitest'
import { splitLines, withoutLineEnd } from '../../src/shared/lines'

it('cuts at \\n and \\r\\n the way split("\\n") cuts at \\n', () => {
  expect(splitLines('a\r\nb\n')).toEqual(['a', 'b', ''])
  expect(splitLines('a\nb')).toEqual(['a', 'b'])
  expect(splitLines('')).toEqual([''])
})

it('keeps a lone \\r, which redraws a line rather than ending it', () => {
  expect(splitLines('a\rb\n')).toEqual(['a\rb', ''])
})

it('drops one line end from a single answer', () => {
  expect(withoutLineEnd('C:/r\r\n')).toBe('C:/r')
  expect(withoutLineEnd('/r\n')).toBe('/r')
  expect(withoutLineEnd('x\n\n')).toBe('x\n')
})
