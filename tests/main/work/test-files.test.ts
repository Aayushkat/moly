import { describe, expect, it } from 'vitest'
import { isTestFile, onlyTests } from '../../../src/main/work/test-files'

describe('isTestFile', () => {
  it.each([
    'src/board.test.ts',
    'src/Board.test.tsx',
    'src/board.spec.js',
    'lib/parse.test.mjs',
    'tests/main/store.ts',
    'packages/app/test/helpers.js',
    'src/__tests__/board.ts',
    'e2e/fixtures/repo.json',
    'spec/models/user_spec.rb',
    'server/handler_test.go',
    'internal/test/fake.go',
    'internal/test/testdata/case.go',
    'test_board.py',
    'app/tests/conftest.py',
    'app/test_models.py'
  ])('%s is a test file', (path) => {
    expect(isTestFile(path)).toBe(true)
  })

  it.each([
    'src/board.ts',
    'src/contest.ts',
    'src/attestation.ts',
    'testing/helpers.ts',
    'contest/entry.ts',
    'src/tests.ts',
    'src/e2e.ts',
    'notes/latest_test.txt',
    'server/handler_test.go.orig',
    'server/handler.go',
    'pkg/parse/testdata/case.go',
    'server/test.go',
    'app/models_test.py',
    'app/conftest.py',
    'app/testing_utils.py',
    '.test.env',
    'README.md',
    'Tests/board.ts',
    'src/Board.Test.ts'
  ])('%s is code', (path) => {
    expect(isTestFile(path)).toBe(false)
  })
})

describe('onlyTests', () => {
  it('is true when every changed file is a test file', () => {
    expect(onlyTests(['src/board.test.ts', 'e2e/board.spec.ts', 'server/handler_test.go'])).toBe(
      true
    )
  })

  it('is false when any changed file is code', () => {
    expect(onlyTests(['src/board.test.ts', 'src/board.ts'])).toBe(false)
  })

  it('is false for no changed files', () => {
    expect(onlyTests([])).toBe(false)
  })
})
