import { expect, it } from 'vitest'
import { linearBearerKey } from '../../src/main/linear/credentials'

it.each(['key', ' key ', 'Bearer key', 'bearer   key'])('normalizes %s', (raw) => {
  expect(linearBearerKey(raw)).toBe('key')
})
it.each(['', 'Bearer ', 'key\n', 'two words', '☃', 'x'.repeat(1025)])(
  'rejects malformed keys (%#)',
  (raw) => {
    expect(() => linearBearerKey(raw)).toThrow()
  }
)
