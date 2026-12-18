import { expect, it } from 'vitest'
import { stoppedWork } from '../../src/shared/background'

it('names the stopped sessions and counts the tasks', () => {
  expect(stoppedWork(['Reviewer'], 3)).toBe('session “Reviewer”, 3 tasks')
  expect(stoppedWork(['A', 'B'], 1)).toBe('session “A”, session “B”, 1 task')
  expect(stoppedWork([], 2)).toBe('2 tasks')
  expect(stoppedWork(['A'], 0)).toBe('session “A”')
})
