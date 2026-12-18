import { expect, it } from 'vitest'
import { hasModeBits, ownedByUser } from '../../src/main/posix-owner'

it('checks the owner on macOS only', () => {
  const uid = process.getuid?.() ?? 0
  expect(ownedByUser({ uid }, 'mac')).toBe(true)
  expect(ownedByUser({ uid: uid + 1 }, 'mac')).toBe(false)
  expect(ownedByUser({ uid: uid + 1 }, 'windows')).toBe(true)
})

it('has mode bits on macOS only', () => {
  expect(hasModeBits('mac')).toBe(true)
  expect(hasModeBits('windows')).toBe(false)
})
