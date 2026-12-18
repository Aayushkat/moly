import { expect, it } from 'vitest'
import {
  backgroundRow,
  backgroundSummary,
  lastLines,
  spawnedRow
} from '../../src/renderer/src/background-rows'
import type { BackgroundItem } from '../../src/shared/types'
import { sessionOf } from '../fixtures/session'

const now = new Date('2026-11-09T12:10:00.000Z')

function item(patch: Partial<BackgroundItem> = {}): BackgroundItem {
  return {
    id: 'task-1',
    kind: 'task',
    name: 'npm test',
    taskType: 'shell',
    state: 'running',
    canStop: true,
    startedAt: '2026-11-09T12:05:48.000Z',
    usage: null,
    context: null,
    ...patch
  }
}

const none = new Set<string>()

it('a row shows reported usage and duration first, then what main observed', () => {
  const usage = { totalTokens: 48_200, toolUses: 12, durationMs: 61_000 }
  expect(backgroundRow(item({ taskType: 'workflow', usage }), now, none)).toEqual({
    id: 'task-1',
    name: 'npm test',
    kindLabel: 'workflow',
    glyph: 'running',
    usage: { tokens: '48.2k', toolUses: '12 tool uses' },
    duration: '1m 01s',
    canStop: true,
    openable: false,
    progress: null
  })
  expect(backgroundRow(item({ usage: { ...usage, toolUses: 1 } }), now, none).usage).toEqual({
    tokens: '48.2k',
    toolUses: '1 tool use'
  })
  expect(backgroundRow(item(), now, none)).toMatchObject({
    kindLabel: 'shell',
    usage: null,
    duration: '4m 12s'
  })
  expect(
    backgroundRow(
      item({
        kind: 'helper',
        taskType: null,
        name: 'explorer',
        canStop: false,
        state: 'paused',
        startedAt: null,
        context: { used: 50_000, size: 200_000 }
      }),
      now,
      none
    )
  ).toMatchObject({
    kindLabel: 'helper',
    glyph: 'paused',
    usage: { context: '25%' },
    duration: null
  })
  expect(backgroundRow(item({ taskType: 'deploy-watch' }), now, none)).toMatchObject({
    kindLabel: 'deploy-watch'
  })
})

it('a live helper with an open permission request shows as waiting, a task with the same id does not', () => {
  const helper = item({ id: 'child:1', kind: 'helper', taskType: null, canStop: false })
  const waiting = new Set(['child:1'])
  expect(backgroundRow(helper, now, waiting).glyph).toBe('waiting')
  expect(backgroundRow(item({ id: 'child:1' }), now, waiting).glyph).toBe('running')
  expect(backgroundSummary([helper, item()], waiting, [])).toEqual({
    glyph: 'waiting',
    parts: ['1 waiting for you', '1 task running']
  })
  expect(backgroundSummary([helper], waiting, [])).toEqual({
    glyph: 'waiting',
    parts: ['1 waiting for you']
  })
})

it('the summary counts only live work', () => {
  expect(backgroundSummary([item(), item({ state: 'paused' })], none, [])).toEqual({
    glyph: 'running',
    parts: ['2 tasks running']
  })
  const finished = {
    session: sessionOf('done', { status: 'idle' }),
    label: 'Done',
    needsYou: false
  }
  expect(backgroundSummary([item()], none, [finished])).toEqual({
    glyph: 'running',
    parts: ['1 task running']
  })
  expect(backgroundSummary([], none, [finished])).toEqual({
    glyph: 'idle',
    parts: []
  })
})

it('spawned rows show completion, compact tokens and stop only active sessions', () => {
  const session = sessionOf('child', {
    status: 'running',
    unread: true,
    context: { used: 48_200, size: 200_000 }
  })
  const helper = { session, label: 'Reviewer', needsYou: false }
  expect(spawnedRow(helper, now)).toMatchObject({
    name: 'Reviewer',
    glyph: 'running',
    tokens: '48.2k',
    canStop: true
  })
  for (const status of ['idle', 'error', 'queued'] as const) {
    expect(spawnedRow({ ...helper, session: { ...session, status } }, now).canStop).toBe(
      status === 'queued'
    )
  }
  expect(spawnedRow({ ...helper, session: { ...session, status: 'idle' } }, now).glyph).toBe('done')
  expect(
    backgroundSummary([item()], none, [
      helper,
      { ...helper, needsYou: true },
      { ...helper, session: { ...session, status: 'idle' } }
    ])
  ).toEqual({ glyph: 'waiting', parts: ['1 waiting for you', '1 session', '1 task running'] })
})

it('a task opens when it has a command or output; a helper never does', () => {
  expect(backgroundRow(item(), now, none).openable).toBe(false)
  expect(backgroundRow(item({ command: 'npm test' }), now, none).openable).toBe(true)
  expect(backgroundRow(item({ hasOutput: true }), now, none).openable).toBe(true)
  expect(backgroundRow(item({ kind: 'helper', command: 'npm test' }), now, none).openable).toBe(
    false
  )
})

it('shows only the last lines of the output', () => {
  const lines = Array.from({ length: 30 }, (_, index) => `line ${index + 1}`)
  expect(lastLines(`${lines.join('\n')}\n\n`).split('\n')).toEqual(lines.slice(-12))
})

it('a row names the latest progress: summary, else description, else the last tool', () => {
  const progressOf = (progress: BackgroundItem['progress']): string | null =>
    backgroundRow(item({ name: 'build-ticket', progress }), now, none).progress
  expect(progressOf(undefined)).toBeNull()
  expect(progressOf({})).toBeNull()
  expect(progressOf({ summary: 'Checked 3 of 5 files', description: 'Review' })).toBe(
    'Checked 3 of 5 files'
  )
  expect(progressOf({ description: 'Review', lastToolName: 'Bash' })).toBe('Review')
  expect(progressOf({ lastToolName: 'Bash' })).toBe('Last tool · Bash')
  expect(progressOf({ description: 'build-ticket', lastToolName: 'Bash' })).toBe('Last tool · Bash')
  expect(progressOf({ description: 'build-ticket' })).toBeNull()
})
