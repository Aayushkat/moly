import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { appendRotating, LOG_LIMIT_BYTES } from '../../src/main/rotating-log'
import { onWindows } from '../fixtures/platform'

const fs = vi.hoisted(() => ({ renameSync: vi.fn() }))
vi.mock('node:fs', async (importOriginal) => {
  const real = await importOriginal<typeof import('node:fs')>()
  fs.renameSync.mockImplementation(real.renameSync)
  return { ...real, renameSync: fs.renameSync }
})

let dir: string
let log: string

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'moly-rotating-log-'))
  log = join(dir, 'start.log')
})
afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

const nearlyFull = (mark: string): string => mark.repeat(LOG_LIMIT_BYTES - 4)

it('appends below the limit, a missing file counting as empty', () => {
  appendRotating(log, 'one\n')
  appendRotating(log, 'two\n')

  expect(readFileSync(log, 'utf8')).toBe('one\ntwo\n')
  expect(readdirSync(dir)).toEqual(['start.log'])
})

it('keeps a file that reaches the limit exactly', () => {
  writeFileSync(log, nearlyFull('a'))

  appendRotating(log, 'end\n')

  expect(statSync(log).size).toBe(LOG_LIMIT_BYTES)
  expect(readdirSync(dir)).toEqual(['start.log'])
})

it('moves the old text to .1 and starts over once the file would pass the limit', () => {
  writeFileSync(log, nearlyFull('a'))

  appendRotating(log, 'next\n')

  expect(readFileSync(`${log}.1`, 'utf8')).toBe(nearlyFull('a'))
  expect(readFileSync(log, 'utf8')).toBe('next\n')
})

it('replaces .1 on the next rotation, so at most two files exist', () => {
  writeFileSync(log, nearlyFull('a'))
  appendRotating(log, 'first\n')
  writeFileSync(log, nearlyFull('b'))

  appendRotating(log, 'second\n')

  expect(readdirSync(dir).sort()).toEqual(['start.log', 'start.log.1'])
  expect(readFileSync(`${log}.1`, 'utf8')).toBe(nearlyFull('b'))
  expect(readFileSync(log, 'utf8')).toBe('second\n')
})

it.skipIf(onWindows)('keeps the mode on the file it starts after a rotation', () => {
  writeFileSync(log, nearlyFull('a'), { mode: 0o600 })

  appendRotating(log, 'next\n', 0o600)

  expect(statSync(log).mode & 0o777).toBe(0o600)
})

it('still appends the line when the rotation fails, then reports the failure', () => {
  writeFileSync(log, nearlyFull('a'))
  mkdirSync(join(`${log}.1`, 'held'), { recursive: true })

  expect(() => appendRotating(log, 'kept\n')).toThrow(`${log}.1`)
  expect(readFileSync(log, 'utf8')).toBe(`${nearlyFull('a')}kept\n`)
})

it('appends without a failure when the other writer rotated the file first', () => {
  writeFileSync(log, nearlyFull('a'))
  fs.renameSync.mockImplementationOnce((from: string, to: string) => {
    renameSync(from, to)
    renameSync(from, to)
  })

  appendRotating(log, 'next\n')

  expect(readFileSync(`${log}.1`, 'utf8')).toBe(nearlyFull('a'))
  expect(readFileSync(log, 'utf8')).toBe('next\n')
})
