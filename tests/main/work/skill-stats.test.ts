import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { dayOf } from '../../../src/shared/day'
import { SkillStats } from '../../../src/main/work/skill-stats'
import {
  countDone,
  moveToFixed,
  pruneStats,
  skillTotals,
  type Stats
} from '../../../src/main/work/stats'
import {
  emptyChecks,
  markBuilt,
  reportCheck,
  reportFixes,
  startWork
} from '../../../src/main/work/work-items'

const FLOW = { name: 'Build flow', skills: ['alpha', 'beta'] }

function finished(): ReturnType<typeof reportFixes> {
  const started = startWork(undefined, 'flow', FLOW, { title: 'Reopen' })
  const built = markBuilt(started.item, emptyChecks())
  const alpha = reportCheck(
    built,
    emptyChecks(),
    {
      step: 'alpha',
      fresh: true,
      findings: [
        { where: 'a.ts', finding: 'One', severity: 'major', scope: 'item' },
        { where: 'b.ts', finding: 'Two', severity: 'minor', scope: 'item' },
        { where: 'c.ts', finding: 'Elsewhere', severity: 'minor', scope: 'repo' }
      ]
    },
    []
  )
  const beta = reportCheck(
    alpha.item,
    alpha.checks,
    { step: 'beta', fresh: false, findings: [] },
    []
  )
  return reportFixes(beta.item, beta.checks, [
    { finding: 'F1', outcome: 'applied', change: 'Done' },
    { finding: 'F2', outcome: 'rejected', reason: 'No' }
  ])
}

describe('counting a finished work item', () => {
  it('adds one row per skill on the day it is done', () => {
    const { item, checks } = finished()
    expect(item.state).toBe('done')
    const stats = countDone({ days: {} }, '2026-11-16', item, checks)
    expect(stats.days['2026-11-16']).toEqual({
      alpha: { items: 1, remarks: 3, outside: 1, fixed: 1, declined: 1, selfChecks: 0 },
      beta: { items: 1, remarks: 0, outside: 0, fixed: 0, declined: 0, selfChecks: 1 }
    })
  })

  it('moves one count from declined to fixed, and never below zero', () => {
    const { item, checks } = finished()
    const counted = countDone({ days: {} }, '2026-11-16', item, checks)
    const moved = moveToFixed(counted, '2026-11-16', 'alpha')
    expect(moved.days['2026-11-16'].alpha).toMatchObject({ fixed: 2, declined: 0 })
    expect(moveToFixed(moved, '2026-11-16', 'alpha')).toEqual(moved)
    expect(moveToFixed(counted, '2026-01-01', 'alpha')).toEqual(counted)
  })
})

describe('the day an item is counted', () => {
  it('is the local calendar day', () => {
    expect(dayOf(new Date(2026, 10, 16, 23, 30))).toBe('2026-11-16')
    expect(dayOf(new Date(2026, 10, 16, 0, 5))).toBe('2026-11-16')
  })
})

describe('pruning and totals', () => {
  const row = { items: 1, remarks: 4, outside: 1, fixed: 2, declined: 1, selfChecks: 0 }
  const stats: Stats = {
    days: {
      '2026-08-18': { alpha: row },
      '2026-08-17': { alpha: row },
      '2026-11-16': { alpha: row, beta: { ...row, fixed: 0, declined: 0 } }
    }
  }

  it('drops days older than 90 and keeps the 90th', () => {
    expect(Object.keys(pruneStats(stats, '2026-11-16').days)).toEqual(['2026-08-18', '2026-11-16'])
  })

  it('sums the last 90 days per skill', () => {
    expect(skillTotals(stats, '2026-11-16')).toEqual([
      { skill: 'alpha', items: 2, remarks: 8, outside: 2, fixed: 4, declined: 2, selfChecks: 0 },
      { skill: 'beta', items: 1, remarks: 4, outside: 1, fixed: 0, declined: 0, selfChecks: 0 }
    ])
  })
})

describe('SkillStats file', () => {
  let dir: string
  let file: SkillStats
  let today = new Date('2026-11-16T10:00:00Z')

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'moly-stats-'))
    today = new Date('2026-11-16T10:00:00Z')
    file = new SkillStats(join(dir, 'checks'), () => today)
  })
  afterEach(() => rm(dir, { recursive: true, force: true }))

  it('reads nothing before any work item is done', async () => {
    expect(await file.totals()).toEqual([])
  })

  it('keeps numbers only, writes in order, and prunes on every write', async () => {
    const { item, checks } = finished()
    await file.update((stats) => countDone(stats, file.today(), item, checks))
    today = new Date('2027-03-01T10:00:00Z')
    await file.update((stats) => countDone(stats, file.today(), item, checks))
    const saved = JSON.parse(await readFile(join(dir, 'checks', 'stats.json'), 'utf8'))
    expect(Object.keys(saved.days)).toEqual(['2027-03-01'])
    expect(JSON.stringify(saved)).not.toContain('Reopen')
    expect((await file.totals()).map(({ skill }) => skill)).toEqual(['alpha', 'beta'])
  })

  it('refuses a file that is not stats', async () => {
    await file.update((stats) => stats)
    await writeFile(join(dir, 'checks', 'stats.json'), '{"days":5}')
    await expect(file.totals()).rejects.toThrow(/could not read/i)
  })
})
