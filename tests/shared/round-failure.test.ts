import { expect, it } from 'vitest'
import { fixTestsPrompt } from '../../src/shared/orchestrator/round-failure'

const LONG_LINE = 'x'.repeat(300)

function failingTest(index: number): string {
  const error = Array.from({ length: 20 }, (_, line) => `${LONG_LINE}${line}`).join('\n')
  return [
    ` FAIL  tests/t${index}.test.ts > suite > test ${index}`,
    `AssertionError: ${error}`,
    '',
    ` ❯ tests/t${index}.test.ts:2:1`,
    '      1| it("a", () => {',
    '      2|   expect(1).toBe(2)',
    '       |             ^',
    '      3| })',
    ''
  ].join('\n')
}

it('adds the end of the output when the failure report is cut short', () => {
  const output = Array.from({ length: 12 }, (_, index) => failingTest(index)).join('\n')
  const prompt = fixTestsPrompt(output, null)
  expect(prompt).toContain('tests/t0.test.ts > suite > test 0')
  expect(prompt).toContain('The end of the test output:')
})
