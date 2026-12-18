import { expect, it } from 'vitest'
import { sessionGlyph, sessionGlyphLabel } from '../../src/renderer/src/glyphs'

const idle = { status: 'idle' as const, paused: false, needsYou: false, done: false }

it('spins for a turn or background work, including after an unread turn', () => {
  expect(sessionGlyph({ ...idle, status: 'running' })).toBe('running')
  expect(sessionGlyph({ ...idle, backgroundRunning: 1 })).toBe('running')
  expect(sessionGlyph({ ...idle, done: true, backgroundRunning: 1 })).toBe('running')
})

it('names the running turn or the background work on hover', () => {
  expect(sessionGlyphLabel({ ...idle, status: 'running', backgroundRunning: 1 })).toBe(
    'Agent working'
  )
  expect(sessionGlyphLabel({ ...idle, backgroundRunning: 1 })).toBe('1 background task running')
  expect(sessionGlyphLabel({ ...idle, backgroundRunning: 3 })).toBe('3 background tasks running')
})

it('keeps needs-you, error and paused above background work', () => {
  expect(sessionGlyph({ ...idle, needsYou: true, backgroundRunning: 1 })).toBe('waiting')
  expect(sessionGlyph({ ...idle, status: 'error', backgroundRunning: 1 })).toBe('error')
  expect(sessionGlyph({ ...idle, paused: true, backgroundRunning: 1 })).toBe('paused')
})

it('stops spinning when the last background work ends', () => {
  expect(sessionGlyph({ ...idle, backgroundRunning: 0 })).toBe('idle')
  expect(sessionGlyph({ ...idle, done: true, backgroundRunning: 0 })).toBe('done')
})
