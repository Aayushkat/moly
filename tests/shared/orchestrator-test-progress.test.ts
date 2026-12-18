import { describe, expect, it } from 'vitest'
import {
  runProgress,
  stageProgress,
  type StageInput,
  type StepHistory
} from '../../src/shared/orchestrator/test-progress'

const MINUTE = 60_000

const HISTORY: StepHistory = [
  { key: 'test:test', total: 400, durationMs: 4 * MINUTE },
  { key: 'build:build', total: null, durationMs: 2 * MINUTE },
  { key: 'e2e:test:e2e', total: 40, durationMs: 10 * MINUTE },
  { key: 'command:make check', total: null, durationMs: 10 * MINUTE }
]

const stageOf =
  (defaults: StageInput) =>
  (patch: Partial<StageInput> = {}): StageInput => ({ ...defaults, ...patch })

const unit = stageOf({
  key: 'test:test',
  kind: 'tests',
  status: 'running',
  elapsedMs: 0,
  counts: { passed: 0, failed: 0, total: null }
})
const build = stageOf({
  key: 'build:build',
  kind: 'build',
  status: 'waiting',
  elapsedMs: 0,
  counts: null
})
const e2e = stageOf({
  key: 'e2e:test:e2e',
  kind: 'tests',
  status: 'waiting',
  elapsedMs: 0,
  counts: null
})

describe('stageProgress', () => {
  it('counts against the total the tool names, exactly', () => {
    const stage = unit({ elapsedMs: MINUTE, counts: { passed: 99, failed: 1, total: 500 } })
    expect(stageProgress(stage, HISTORY)).toEqual({
      mode: 'counts',
      percent: 20,
      leftMs: 4 * MINUTE,
      total: 500,
      totalApprox: false
    })
  })

  it('counts against the last run total, marked approximate, when the tool names none', () => {
    const stage = unit({ elapsedMs: 2 * MINUTE, counts: { passed: 200, failed: 0, total: null } })
    expect(stageProgress(stage, HISTORY)).toMatchObject({
      mode: 'counts',
      percent: 50,
      leftMs: 2 * MINUTE,
      total: 400,
      totalApprox: true
    })
  })

  it('takes the time left from the last run until the first test finishes', () => {
    const stage = unit({ elapsedMs: 30_000 })
    expect(stageProgress(stage, HISTORY)).toMatchObject({ percent: 0, leftMs: 3.5 * MINUTE })
  })

  it('stays below 100% with no time left when more tests pass than the last run had', () => {
    const stage = unit({ elapsedMs: 5 * MINUTE, counts: { passed: 450, failed: 0, total: null } })
    expect(stageProgress(stage, HISTORY)).toMatchObject({ percent: 99, leftMs: 0 })
  })

  it('gives a first run what passed and no percentage', () => {
    const stage = unit({ key: 'test:new', counts: { passed: 12, failed: 0, total: null } })
    expect(stageProgress(stage, HISTORY)).toEqual({
      mode: 'first-run',
      percent: null,
      leftMs: null,
      total: null,
      totalApprox: false
    })
  })

  it('shows a finished stage whole', () => {
    const stage = unit({ status: 'done', elapsedMs: 5 * MINUTE })
    expect(stageProgress(stage, HISTORY)).toMatchObject({ percent: 100, leftMs: 0 })
  })

  it('expects a stage that has not started to take as long as last time', () => {
    expect(stageProgress(build(), HISTORY)).toMatchObject({ percent: 0, leftMs: 2 * MINUTE })
    expect(stageProgress(e2e(), HISTORY)).toMatchObject({ percent: 0, leftMs: 10 * MINUTE })
  })

  it('rounds the percentage', () => {
    const stage = unit({ elapsedMs: MINUTE, counts: { passed: 312, failed: 0, total: 340 } })
    expect(stageProgress(stage, HISTORY).percent).toBe(92)
  })

  it('measures a tool it cannot read by the last run time', () => {
    const stage = unit({ key: 'command:make check', elapsedMs: 4 * MINUTE, counts: null })
    expect(stageProgress(stage, HISTORY)).toEqual({
      mode: 'time',
      percent: 40,
      leftMs: 6 * MINUTE,
      total: null,
      totalApprox: false
    })
  })

  it('stays below 100% with no time left once it runs past the last run time', () => {
    const stage = unit({ key: 'command:make check', elapsedMs: 15 * MINUTE, counts: null })
    expect(stageProgress(stage, HISTORY)).toMatchObject({ percent: 99, leftMs: 0 })
  })

  it('measures by time when neither this run nor the last names a total', () => {
    const stage = unit({
      key: 'command:make check',
      elapsedMs: 5 * MINUTE,
      counts: { passed: 30, failed: 0, total: null }
    })
    expect(stageProgress(stage, HISTORY)).toMatchObject({ mode: 'time', percent: 50 })
  })

  it('measures by time when the total is zero', () => {
    const stage = unit({ elapsedMs: MINUTE, counts: { passed: 0, failed: 0, total: 0 } })
    expect(stageProgress(stage, HISTORY)).toMatchObject({ mode: 'time', percent: 25 })
  })

  it('stays below 100% when the last run took no time', () => {
    const history: StepHistory = [{ key: 'test:test', total: null, durationMs: 0 }]
    const stage = unit({ elapsedMs: MINUTE, counts: null })
    expect(stageProgress(stage, history)).toMatchObject({ percent: 99, leftMs: 0 })
  })
})

describe('runProgress', () => {
  it('weighs stages by how long they took last time, not by their test counts', () => {
    const progress = runProgress(
      [
        unit({ status: 'done', elapsedMs: 4 * MINUTE }),
        build({ status: 'done', elapsedMs: 2 * MINUTE }),
        e2e({
          status: 'running',
          elapsedMs: 5 * MINUTE,
          counts: { passed: 20, failed: 0, total: 40 }
        })
      ],
      HISTORY
    )
    expect(progress).toMatchObject({ mode: 'counts', percent: 69, leftMs: 5 * MINUTE })
  })

  it('adds the past time of the stages still to come to the time left', () => {
    const progress = runProgress(
      [
        unit({ elapsedMs: 2 * MINUTE, counts: { passed: 200, failed: 0, total: null } }),
        build(),
        e2e()
      ],
      HISTORY
    )
    expect(progress).toMatchObject({ mode: 'counts', percent: 13, leftMs: 14 * MINUTE })
  })

  it('stays exact while a build is measured by time', () => {
    const progress = runProgress(
      [
        unit({ status: 'done', elapsedMs: 4 * MINUTE }),
        build({ status: 'running', elapsedMs: MINUTE }),
        e2e()
      ],
      HISTORY
    )
    expect(progress.mode).toBe('counts')
  })

  it('becomes approximate once a test tool cannot be read', () => {
    const progress = runProgress(
      [
        unit({ status: 'done', elapsedMs: 4 * MINUTE }),
        build({ status: 'done' }),
        e2e({ status: 'running', elapsedMs: MINUTE })
      ],
      HISTORY
    )
    expect(progress).toMatchObject({ mode: 'time', percent: 44, leftMs: 9 * MINUTE })
  })

  it('is exact again once the stage it could not read is done', () => {
    const progress = runProgress(
      [
        unit({ key: 'command:make check', status: 'done', elapsedMs: 10 * MINUTE, counts: null }),
        e2e({ status: 'running', elapsedMs: MINUTE, counts: { passed: 4, failed: 0, total: 40 } })
      ],
      HISTORY
    )
    expect(progress.mode).toBe('counts')
  })

  it('is measured by time while nothing has been counted', () => {
    const progress = runProgress([build({ status: 'running', elapsedMs: MINUTE })], HISTORY)
    expect(progress).toMatchObject({ mode: 'time', percent: 50 })
  })

  it('stays below 100% with no time left when the run goes past the last one', () => {
    const progress = runProgress(
      [
        unit({ status: 'done', elapsedMs: 6 * MINUTE }),
        build({ status: 'done', elapsedMs: 3 * MINUTE }),
        e2e({
          status: 'running',
          elapsedMs: 20 * MINUTE,
          counts: { passed: 60, failed: 2, total: null }
        })
      ],
      HISTORY
    )
    expect(progress).toMatchObject({ percent: 99, leftMs: 0 })
  })

  it('is whole once every stage is done', () => {
    const progress = runProgress(
      [unit({ status: 'done' }), build({ status: 'done' }), e2e({ status: 'done' })],
      HISTORY
    )
    expect(progress).toMatchObject({ percent: 100, leftMs: 0 })
  })

  it('is whole with no stages to run', () => {
    expect(runProgress([], HISTORY)).toMatchObject({ percent: 100, leftMs: 0 })
  })

  it('gives no percentage when a stage has never run before', () => {
    const progress = runProgress([unit(), build({ key: 'build:new' }), e2e()], HISTORY)
    expect(progress).toMatchObject({ mode: 'first-run', percent: null, leftMs: null })
    expect(progress.stages[0].mode).toBe('counts')
  })
})
