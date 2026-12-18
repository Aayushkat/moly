import { expect, it } from 'vitest'
import { checkTime } from '../../src/renderer/src/components/skills/check-time'

it('formats local today, tomorrow and other dates without seconds', () => {
  const now = new Date(2026, 10, 14, 12)
  expect(checkTime(new Date(2026, 10, 14, 9, 5, 32).toISOString(), now)).toBe('Today 09:05')
  expect(checkTime(new Date(2026, 10, 15, 16, 30, 59).toISOString(), now)).toBe('Tomorrow 16:30')
  expect(checkTime(new Date(2026, 10, 16, 9, 5).toISOString(), now)).toBe('Nov 16, 2026 09:05')
})
it('recognizes tomorrow across month and year boundaries', () => {
  const now = new Date(2026, 11, 31, 23, 59)
  expect(checkTime(new Date(2027, 0, 1, 0, 1).toISOString(), now)).toBe('Tomorrow 00:01')
})
