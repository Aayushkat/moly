import { expect, it } from 'vitest'
import { compactAction, type CompactPhase } from '../../src/main/agents/compact-policy'

const completed = { cancelled: false, held: false, failed: false, complete: true, longEnough: true }
const phases: CompactPhase[] = [
  { step: 'handover', mode: 'smart' },
  { step: 'handover', mode: 'fresh' },
  { step: 'native', saved: false, fallback: false },
  { step: 'native', saved: false, fallback: true },
  { step: 'native', saved: true, fallback: false }
]
it.each(phases)('Stop is terminal in %j', (phase) => {
  expect(compactAction(phase, { ...completed, cancelled: true })).toBe('stop')
  expect(compactAction(phase, { ...completed, held: true, failed: true })).toBe('stop')
})
it('selects saving, fresh handover, and native completion', () => {
  expect(compactAction(phases[0], completed)).toBe('save')
  expect(compactAction(phases[1], completed)).toBe('fresh')
  expect(compactAction(phases[2], completed)).toBe('finish')
  expect(compactAction(phases[4], completed)).toBe('continue')
})
it('falls back on errors and short replies, and continues saved handovers on real errors', () => {
  expect(compactAction(phases[0], { ...completed, failed: true })).toBe('fallback')
  expect(compactAction(phases[0], { ...completed, longEnough: false })).toBe('fallback')
  expect(compactAction(phases[2], { ...completed, failed: true })).toBe('fail')
  expect(compactAction(phases[4], { ...completed, failed: true })).toBe('continue')
})
