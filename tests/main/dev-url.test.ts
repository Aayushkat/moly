import { describe, expect, it } from 'vitest'
import { findDevServerUrl } from '../../src/shared/dev-url'

describe('findDevServerUrl', () => {
  it.each([
    ['  ➜  Local:   http://localhost:5173/', 'http://localhost:5173/'],
    ['listening on http://0.0.0.0:8000.', 'http://localhost:8000'],
    ['see https://github.com', null],
    ['(https://[::1]:3000/path).', 'https://[::1]:3000/path'],
    ['http://127.0.0.1:8080/a, http://localhost:9000', 'http://127.0.0.1:8080/a'],
    ['http://localhost:3000.evil.test', null],
    ['http://localhost:99999', null],
    ['http://localhost', null]
  ])('%s', (text, expected) => expect(findDevServerUrl(text)).toBe(expected))
})
