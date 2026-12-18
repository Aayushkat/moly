import { expect, it } from 'vitest'
import { insertMember, removeMember } from '../../src/main/skills/json-text'

const group = 'g'

function roundTrip(text: string, key: string): string {
  const edited = removeMember(text, group, key)
  if (!edited) throw new Error('member not found')
  const restored = insertMember(edited[0], group, key, edited[1])
  if (restored === null) throw new Error('not restored')
  return restored
}

it.each([
  ['compact', '{"g":{"a":1,"b":2,"c":3}}'],
  [
    'tab-indented with CRLF',
    '{\r\n\t"g": {\r\n\t\t"a": 1,\r\n\t\t"b": 2.50,\r\n\t\t"c": 3\r\n\t}\r\n}\r\n'
  ],
  ['only member', '{\n  "g": {\n    "b": 2\n  }\n}\n'],
  ['empty-looking value after the group', '{"g": { "b": [1, 2] }, "h": {}}']
])('restores %s text byte for byte', (_name, text) => {
  expect(roundTrip(text, 'b')).toBe(text)
})

it('removes the first, middle and last member without touching the rest', () => {
  const text = '{\n  "g": {\n    "a": 1,\n    "b": 2,\n    "c": 3\n  }\n}\n'
  expect(removeMember(text, group, 'a')?.[0]).toBe('{\n  "g": {\n    "b": 2,\n    "c": 3\n  }\n}\n')
  expect(removeMember(text, group, 'b')?.[0]).toBe('{\n  "g": {\n    "a": 1,\n    "c": 3\n  }\n}\n')
  expect(removeMember(text, group, 'c')?.[0]).toBe('{\n  "g": {\n    "a": 1,\n    "b": 2\n  }\n}\n')
})

it('returns null for a missing key or group', () => {
  expect(removeMember('{"g":{"a":1}}', group, 'x')).toBeNull()
  expect(removeMember('{"h":{"a":1}}', group, 'a')).toBeNull()
})

it('leaves a file that already has the key as it is', () => {
  const edited = removeMember('{"g":{"a":1,"b":2}}', group, 'b')
  expect(edited && insertMember('{"g":{"a":1,"b":3}}', group, 'b', edited[1])).toBe(
    '{"g":{"a":1,"b":3}}'
  )
})

it('creates the file and the group on an empty text', () => {
  const edited = removeMember('{"g":{"a":1}}', group, 'a')
  expect(edited && insertMember('', group, 'a', edited[1])).toBe('{\n  "g": { "a":1 }\n}\n')
})
