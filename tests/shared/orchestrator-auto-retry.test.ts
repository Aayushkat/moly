import { describe, expect, it } from 'vitest'
import {
  AUTO_RETRY_WAIT_MS,
  MAX_AUTO_TRIES,
  autoRetryDecision,
  nextAutoTry,
  stuckRetryStep,
  type StuckRetryStep,
  type AutoRetryDecision,
  type AutoRetryInput
} from '../../src/shared/orchestrator/auto-retry'
import {
  STOP_KINDS,
  type OrchestratorTask,
  type StopKind,
  type TaskStop
} from '../../src/shared/orchestrator/state'
import { orchestratorTask } from '../fixtures/orchestrator'

const STOPPED = Date.parse('2026-12-10T10:00:00.000Z')
const at = (minutes: number): string => new Date(STOPPED + minutes * 60_000).toISOString()

const decide = (patch: Partial<AutoRetryInput> = {}): AutoRetryDecision =>
  autoRetryDecision({
    kind: 'tests-failed',
    tries: 0,
    mainMoved: false,
    stoppedAt: at(0),
    now: at(1),
    causeCleared: false,
    ...patch
  })

const WAITS_FOR_TIME: StopKind[] = ['connection', 'limit', 'no-room']
const WAITS_FOR_MAIN: StopKind[] = ['tests-failed', 'check-could-not-run']
const NEVER_BY_ITSELF: StopKind[] = ['needs-author', 'other']

describe('autoRetryDecision', () => {
  it('sorts every stop kind into one rule', () => {
    expect([...WAITS_FOR_MAIN, ...WAITS_FOR_TIME, ...NEVER_BY_ITSELF].sort()).toEqual(
      [...STOP_KINDS].sort()
    )
  })

  describe.each(WAITS_FOR_MAIN)('%s', (kind) => {
    it('waits for main while it has not moved', () => {
      expect(decide({ kind })).toEqual({ kind: 'when-main-moves' })
    })

    it('does not count time or a cleared cause as main moving', () => {
      expect(decide({ kind, now: at(600), causeCleared: true })).toEqual({
        kind: 'when-main-moves'
      })
    })

    it('retries now once main moved', () => {
      expect(decide({ kind, mainMoved: true })).toEqual({ kind: 'retry-now', cause: 'main-moved' })
    })
  })

  describe.each(WAITS_FOR_TIME)('%s', (kind) => {
    it('retries 30 minutes after it stopped', () => {
      expect(decide({ kind })).toEqual({ kind: 'retry-at', at: at(30) })
    })

    it('retries now once the 30 minutes passed, to the millisecond', () => {
      expect(decide({ kind, now: at(30) })).toEqual({ kind: 'retry-now', cause: 'waited' })
      expect(
        decide({ kind, now: new Date(STOPPED + AUTO_RETRY_WAIT_MS - 1).toISOString() })
      ).toEqual({ kind: 'retry-at', at: at(30) })
    })

    it('retries now, sooner, once the cause is known to be gone', () => {
      expect(decide({ kind, causeCleared: true })).toEqual({ kind: 'retry-now', cause: 'cleared' })
    })

    it('does not treat main moving as the cause going away', () => {
      expect(decide({ kind, mainMoved: true })).toEqual({ kind: 'retry-at', at: at(30) })
    })
  })

  describe.each(NEVER_BY_ITSELF)('%s', (kind) => {
    it.each([
      ['main moved', { mainMoved: true }],
      ['a long wait', { now: at(600) }],
      ['the cause cleared', { causeCleared: true }]
    ])('waits for the author after %s', (_name, patch) => {
      expect(decide({ kind, ...patch })).toEqual({ kind: 'wait-for-author' })
    })
  })

  describe('the try limit', () => {
    const ready: Record<StopKind, Partial<AutoRetryInput>> = {
      'tests-failed': { mainMoved: true },
      'check-could-not-run': { mainMoved: true },
      connection: { causeCleared: true },
      limit: { causeCleared: true },
      'no-room': { causeCleared: true },
      'needs-author': {},
      other: {}
    }

    it.each(STOP_KINDS)('%s waits for the author after two tries', (kind) => {
      expect(decide({ kind, ...ready[kind], tries: MAX_AUTO_TRIES })).toEqual({
        kind: 'wait-for-author'
      })
    })

    it('allows the second try after one', () => {
      expect(decide({ kind: 'tests-failed', mainMoved: true, tries: MAX_AUTO_TRIES - 1 })).toEqual({
        kind: 'retry-now',
        cause: 'main-moved'
      })
    })

    it('allows a try again when the count is back at 0', () => {
      const exhausted = { kind: 'tests-failed', mainMoved: true, tries: MAX_AUTO_TRIES } as const
      expect(decide(exhausted)).toEqual({ kind: 'wait-for-author' })
      expect(decide({ ...exhausted, tries: 0 })).toEqual({ kind: 'retry-now', cause: 'main-moved' })
    })

    it('stops waiting for time once the tries are used', () => {
      expect(decide({ kind: 'connection', now: at(600), tries: MAX_AUTO_TRIES })).toEqual({
        kind: 'wait-for-author'
      })
    })
  })
})

describe('nextAutoTry', () => {
  const stuck = (patch: Partial<OrchestratorTask> = {}): OrchestratorTask =>
    orchestratorTask({ status: 'stuck', stop: { kind: 'tests-failed', at: at(0) }, ...patch })

  it.each(WAITS_FOR_MAIN)('says %s tries when main moves', (kind) => {
    expect(nextAutoTry(stuck({ stop: { kind, at: at(0) } }), at(5))).toEqual({
      kind: 'when-main-moves'
    })
  })

  it.each(WAITS_FOR_TIME)('says %s tries 30 minutes after it stopped', (kind) => {
    expect(nextAutoTry(stuck({ stop: { kind, at: at(0) } }), at(5))).toEqual({
      kind: 'retry-at',
      at: at(30)
    })
  })

  it.each(NEVER_BY_ITSELF)('says nothing for %s', (kind) => {
    expect(nextAutoTry(stuck({ stop: { kind, at: at(0) } }), at(5))).toBeNull()
  })

  it('says nothing once the tries are used', () => {
    expect(nextAutoTry(stuck({ autoTries: MAX_AUTO_TRIES }), at(5))).toBeNull()
  })

  it('says it tries now once the wait is over', () => {
    expect(nextAutoTry(stuck({ stop: { kind: 'limit', at: at(0) } }), at(31))).toEqual({
      kind: 'retry-now',
      cause: 'waited'
    })
  })

  it('says nothing for a task that is not stuck', () => {
    expect(nextAutoTry(stuck({ status: 'running' }), at(5))).toBeNull()
  })

  it('reads a task stuck before stops were kept from its rounds', () => {
    const old = stuck()
    delete old.stop
    expect(nextAutoTry(old, at(5))).toBeNull()
    expect(
      nextAutoTry({ ...old, check: { phase: 'tests', failedRounds: 3, extraRounds: 0 } }, at(5))
    ).toEqual({ kind: 'when-main-moves' })
  })
})

describe('stuckRetryStep', () => {
  const step = (stop: TaskStop, main: string, causeCleared = false): StuckRetryStep =>
    stuckRetryStep({ stop, autoTries: 1 }, main, at(1), causeCleared)

  it.each(WAITS_FOR_MAIN)('notes main for %s before anything else', (kind) => {
    expect(step({ kind, at: at(0) }, 'abc')).toEqual({ kind: 'note-main' })
  })

  it('retries once main is past the tip it noted, and not on an unread main', () => {
    const stop: TaskStop = { kind: 'tests-failed', at: at(0), main: 'abc' }
    expect(step(stop, 'abc')).toEqual({ kind: 'when-main-moves' })
    expect(step(stop, '')).toEqual({ kind: 'when-main-moves' })
    expect(step({ ...stop, main: undefined }, '')).toEqual({ kind: 'when-main-moves' })
    expect(step(stop, 'def')).toEqual({ kind: 'retry-now', cause: 'main-moved' })
  })

  it('never notes main for a stop that waits for time, and passes on its cleared cause', () => {
    expect(step({ kind: 'connection', at: at(0) }, 'abc')).toEqual({
      kind: 'retry-at',
      at: at(30)
    })
    expect(step({ kind: 'connection', at: at(0) }, 'abc', true)).toEqual({
      kind: 'retry-now',
      cause: 'cleared'
    })
  })
})
