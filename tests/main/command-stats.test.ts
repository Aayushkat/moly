import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { CommandRefusal, CommandUnavailable } from '../../src/shared/localized-error'
import * as atomic from '../../src/main/atomic-write'
import { CommandRegistry, RefusedResult } from '../../src/main/comms/command-registry'
import { CommandStats, COMMAND_STATS_FILE } from '../../src/main/comms/command-stats'
import {
  countCommand,
  pruneCommandCounts,
  UNKNOWN_COMMAND
} from '../../src/main/comms/command-counts'
import { sessionKind } from '../../src/main/comms/session-kind'
import { defaultState } from '../../src/main/store'
import { sessionOf } from '../fixtures/session'

vi.mock('electron', () => ({ app: { getPath: () => '/app/data' } }))
const ctx = { callerSessionId: 's', spaceId: 'space', linear: false, jira: false }
let dir: string | undefined

afterEach(async () => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  if (dir) await rm(dir, { recursive: true, force: true })
  dir = undefined
})

it('counts calls by kind and separates failures, refusals and unavailable calls', async () => {
  dir = await mkdtemp(join(tmpdir(), 'command-stats-'))
  const stats = new CommandStats(dir, () => new Date(2026, 11, 10))
  await stats.load()
  const registry = new CommandRegistry(() => false)
  registry.add({ name: 'read', shape: { n: z.number() }, access: 'read', run: async () => 'ok' })
  registry.add({
    name: 'refuse',
    shape: {},
    access: 'write',
    run: async () => {
      throw new CommandRefusal('No')
    }
  })
  registry.add({
    name: 'hidden',
    shape: {},
    access: 'read',
    available: () => false,
    run: async () => 'no'
  })
  registry.add({
    name: 'unavailable',
    shape: {},
    access: 'read',
    run: async () => {
      throw new CommandUnavailable('No')
    }
  })
  registry.add({
    name: 'decline',
    shape: {},
    access: 'write',
    run: async () => new RefusedResult({ delivered: false })
  })
  registry.onDispatched((event) => stats.record(event, 'planner'))
  expect((await registry.dispatch(ctx, 'read', { n: 1 })).kind).toBe('done')
  await registry.dispatch(ctx, 'read', {})
  await registry.dispatch(ctx, 'refuse', {})
  expect(await registry.dispatch(ctx, 'decline', {})).toMatchObject({
    kind: 'done',
    value: { delivered: false }
  })
  await registry.dispatch(ctx, 'hidden', {})
  await registry.dispatch(ctx, 'unavailable', {})
  for (let i = 0; i < 100; i++) await registry.dispatch(ctx, `unknown-${i}`, {})
  expect(stats.today()).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ command: 'read', planner: 2, errors: 1 }),
      expect.objectContaining({ command: 'refuse', planner: 1, refusals: 1, errors: 0 }),
      expect.objectContaining({ command: 'hidden', toolUnavailable: 1 }),
      expect.objectContaining({ command: UNKNOWN_COMMAND, planner: 100, toolUnavailable: 100 })
    ])
  )
  expect(stats.today()).toHaveLength(6)
  expect(stats.today().find((row) => row.command === 'unavailable')).toMatchObject({
    toolUnavailable: 1,
    errors: 0
  })
  await stats.flush()
  const restored = new CommandStats(dir, () => new Date(2026, 11, 10))
  await restored.load()
  expect(restored.today()).toEqual(stats.today())
})

it('never lets a listener failure change the command reply', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  const registry = new CommandRegistry(() => false)
  registry.add({ name: 'ok', shape: {}, access: 'read', run: async () => 42 })
  registry.onDispatched(() => {
    throw new Error('disk')
  })
  expect(await registry.dispatch(ctx, 'ok', {})).toMatchObject({ kind: 'done', value: 42 })
})

it('keeps exactly 90 calendar days and starts a fresh row after midnight', () => {
  const stats = countCommand(
    { days: {} },
    '2026-09-11',
    'read',
    'plain',
    { kind: 'unavailable' },
    false
  )
  expect(pruneCommandCounts(stats, '2026-12-09').days['2026-09-11']).toBeDefined()
  expect(pruneCommandCounts(stats, '2026-12-10').days).toEqual({})
  expect(pruneCommandCounts(stats, '2026-09-10').days).toEqual(stats.days)
  const next = countCommand(stats, '2026-09-12', 'read', 'checker', { kind: 'unavailable' }, false)
  expect(next.days['2026-09-12'].read).toMatchObject({ checker: 1, plain: 0 })
})

it('uses the recorded conversation including handovers, not another session in the same worktree', () => {
  const state = defaultState()
  state.sessions = [
    sessionOf('old', { supersededBy: 'current' }),
    sessionOf('current'),
    sessionOf('sibling', { taskId: 'current' }),
    sessionOf('plan', { planner: true }),
    sessionOf('check', { checker: { chain: 'c', item: 'W1', step: 'review', reminders: 0 } })
  ]
  expect(
    sessionKind(
      state,
      state.sessions.find(({ id }) => id === 'current'),
      'old'
    )
  ).toBe('orchestrator')
  expect(
    sessionKind(
      state,
      state.sessions.find(({ id }) => id === 'sibling'),
      'old'
    )
  ).toBe('plain')
  expect(
    sessionKind(
      state,
      state.sessions.find(({ id }) => id === 'plan'),
      'old'
    )
  ).toBe('planner')
  expect(
    sessionKind(
      state,
      state.sessions.find(({ id }) => id === 'check'),
      'old'
    )
  ).toBe('checker')
  state.sessions[1].removing = true
  expect(
    sessionKind(
      state,
      state.sessions.find(({ id }) => id === 'current'),
      'old'
    )
  ).toBe('plain')
})

it('coalesces writes and clears its timer on flush', async () => {
  dir = await mkdtemp(join(tmpdir(), 'command-stats-'))
  const stats = new CommandStats(dir)
  await stats.load()
  vi.useFakeTimers()
  for (let i = 0; i < 100; i++)
    stats.record(
      { caller: ctx, name: 'read', known: true, refused: false, outcome: { kind: 'unavailable' } },
      'plain'
    )
  expect(vi.getTimerCount()).toBe(1)
  await expect(readFile(join(dir, COMMAND_STATS_FILE))).rejects.toMatchObject({ code: 'ENOENT' })
  await stats.flush()
  expect(vi.getTimerCount()).toBe(0)
  expect(JSON.parse(await readFile(join(dir, COMMAND_STATS_FILE), 'utf8')).days).toEqual(
    expect.any(Object)
  )
})

it('reports corrupt reads and logs failed writes while retaining counts for retry', async () => {
  dir = await mkdtemp(join(tmpdir(), 'command-stats-'))
  await writeFile(join(dir, COMMAND_STATS_FILE), '{}')
  const stats = new CommandStats(dir)
  await expect(stats.load()).rejects.toThrow('Could not read command counts (invalid)')
  stats.record(
    { caller: ctx, name: 'read', known: true, refused: false, outcome: { kind: 'unavailable' } },
    'plain'
  )
  await stats.flush()
  expect(await readFile(join(dir, COMMAND_STATS_FILE), 'utf8')).toBe('{}')
  const log = vi.spyOn(console, 'error').mockImplementation(() => {})
  const blocked = join(dir, 'file')
  await writeFile(blocked, '')
  const unwritable = new CommandStats(blocked)
  unwritable.record(
    { caller: ctx, name: 'read', known: true, refused: false, outcome: { kind: 'unavailable' } },
    'plain'
  )
  await unwritable.flush()
  expect(log).toHaveBeenCalledOnce()
  expect(unwritable.today()[0].plain).toBe(1)
})

it('writes the coalesced batch when the timer fires', async () => {
  dir = await mkdtemp(join(tmpdir(), 'command-stats-'))
  const stats = new CommandStats(dir, () => new Date(2026, 11, 10))
  await stats.load()
  const write = atomic.writeAtomically
  let saved: (() => void) | undefined
  const written = new Promise<void>((resolve) => {
    saved = resolve
  })
  const spy = vi.spyOn(atomic, 'writeAtomically').mockImplementation(async (...args) => {
    await write(...args)
    saved?.()
  })
  vi.useFakeTimers()
  for (let i = 0; i < 100; i++)
    stats.record(
      { caller: ctx, name: 'read', known: true, refused: false, outcome: { kind: 'unavailable' } },
      'plain'
    )
  await vi.advanceTimersByTimeAsync(4_999)
  expect(spy).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(1)
  await written
  expect(spy).toHaveBeenCalledOnce()
  expect(
    JSON.parse(await readFile(join(dir, COMMAND_STATS_FILE), 'utf8')).days['2026-12-10'].read
  ).toEqual({
    plain: 100,
    orchestrator: 0,
    planner: 0,
    checker: 0,
    errors: 0,
    refusals: 0,
    toolUnavailable: 100
  })
  await stats.flush()
  expect(vi.getTimerCount()).toBe(0)
  expect(spy).toHaveBeenCalledOnce()
})
