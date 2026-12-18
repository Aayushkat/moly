import { expect, it } from 'vitest'
import { resolveMacLimit } from '../../src/shared/task-limit'

it('resolves Auto to the ceiling and leaves a chosen limit alone', () => {
  expect(resolveMacLimit('auto', 4)).toBe(4)
  expect(resolveMacLimit(6, 4)).toBe(6)
  expect(resolveMacLimit(null, 4)).toBeNull()
})
