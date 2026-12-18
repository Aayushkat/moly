import { describe, expect, it } from 'vitest'
import {
  libraryUse,
  sortLibrary,
  libraryUseLabel,
  libraryOrder,
  matchesLibraryFilter,
  type LibraryOrder,
  type LibraryRow,
  type LibraryUse
} from '../../src/renderer/src/components/skills/library-usage'
import { unknownUseText } from '../../src/renderer/src/components/skills/tidy-text'
import { t } from '../../src/renderer/src/strings/t'
import type { SkillUsage, SkillsScope } from '../../src/shared/types'
import { target } from '../fixtures/skills'

const NOW = new Date('2026-12-10T12:00:00Z')
const DAY = 86_400_000
const ago = (days: number): string => new Date(NOW.getTime() - days * DAY).toISOString()

const usage = (skills: SkillUsage['skills']): SkillUsage => ({ skills, days: [], projects: [] })

const scopes: SkillsScope[] = [
  {
    scope: { kind: 'base' },
    label: 'All spaces',
    targets: [
      target('base:claude', 'claude', '/home/.claude/skills', { review: 'current', cx: 'current' }),
      target('base:codex', 'codex', '/home/.agents/skills', { cx: 'current', gone: 'foreign' })
    ]
  },
  {
    scope: { kind: 'space', spaceId: 'own' },
    label: 'Own',
    targets: [target('space:own:grok', 'grok', '/own/grok/skills', { cx: 'edited' })]
  }
]

describe('libraryUse', () => {
  it('reads the bare-name calls, ignoring a plugin copy', () => {
    const history = usage([
      { name: 'review', pack: 'tools', calls: 40, lastCall: ago(0) },
      { name: 'review', calls: 5, lastCall: ago(1) }
    ])
    expect(libraryUse({ name: 'review' }, scopes, history)).toEqual({
      kind: 'counted',
      calls: 5,
      lastCall: ago(1)
    })
  })

  it('reads a skill only a plugin copy was called by as unused', () => {
    const history = usage([{ name: 'review', pack: 'tools', calls: 4, lastCall: ago(2) }])
    expect(libraryUse({ name: 'review' }, scopes, history)).toEqual({ kind: 'unused' })
  })

  it('reads no calls as unknown, never unused, while the skill is on for an uncounted agent', () => {
    expect(libraryUse({ name: 'cx' }, scopes, usage([]))).toEqual({
      kind: 'unknown',
      agents: ['codex', 'grok']
    })
  })

  it('ignores a same-name skill Moly does not manage in an agent folder', () => {
    expect(libraryUse({ name: 'gone' }, scopes, usage([]))).toEqual({ kind: 'unused' })
  })

  it('reads every skill as unknown while history is not loaded', () => {
    expect(libraryUse({ name: 'review' }, scopes, null)).toEqual({ kind: 'unknown', agents: [] })
    expect(libraryUse({ name: 'cx' }, scopes, null)).toEqual({
      kind: 'unknown',
      agents: ['codex', 'grok']
    })
  })

  it('counts calls even when the skill is also on for an uncounted agent', () => {
    expect(
      libraryUse({ name: 'cx' }, scopes, usage([{ name: 'cx', calls: 2, lastCall: ago(3) }]))
    ).toEqual({ kind: 'counted', calls: 2, lastCall: ago(3) })
  })
})

describe('libraryUseLabel', () => {
  it('words counted, unused and unknown use without a zero for unknown', () => {
    expect(libraryUseLabel({ kind: 'counted', calls: 12, lastCall: ago(3) }, NOW)).toBe(
      '12× in 30 days · last used 3d ago'
    )
    expect(libraryUseLabel({ kind: 'unused' }, NOW)).toBe(t('skills.libraryUnused'))
    expect(libraryUseLabel({ kind: 'unknown', agents: ['codex'] }, NOW)).toBe(
      unknownUseText(['codex'])
    )
    expect(libraryUseLabel({ kind: 'unknown', agents: [] }, NOW)).toBe(
      t('skills.libraryUsePending')
    )
  })
})

describe('sortLibrary', () => {
  const row = (name: string, use: LibraryUse, addedDaysAgo = 100): LibraryRow => ({
    skill: { name, addedAt: ago(addedDaysAgo) },
    use
  })
  const rows = [
    row('zeta', { kind: 'unknown', agents: ['codex'] }, 1),
    row('beta', { kind: 'counted', calls: 4, lastCall: ago(10) }, 50),
    row('alpha', { kind: 'unused' }, 5),
    row('gamma', { kind: 'counted', calls: 9, lastCall: ago(1) }, 20),
    row('delta', { kind: 'counted', calls: 4, lastCall: ago(20) }, 30),
    row('eta', { kind: 'unknown', agents: [] }, 2),
    row('omega', { kind: 'unused' }, 40)
  ]
  const order = (by: LibraryOrder): string[] => sortLibrary(rows, by).map(({ skill }) => skill.name)

  it('puts the most calls first, ties by name, unknown after every counted skill', () => {
    expect(order('mostUsed')).toEqual(['gamma', 'beta', 'delta', 'alpha', 'omega', 'eta', 'zeta'])
  })

  it('puts never-used first, then the oldest last call, unknown last', () => {
    expect(order('leastRecentlyUsed')).toEqual([
      'alpha',
      'omega',
      'delta',
      'beta',
      'gamma',
      'eta',
      'zeta'
    ])
  })

  it('orders by name', () => {
    expect(order('name')).toEqual(['alpha', 'beta', 'delta', 'eta', 'gamma', 'omega', 'zeta'])
  })

  it('puts the newest added first', () => {
    expect(order('recentlyAdded')).toEqual([
      'zeta',
      'eta',
      'alpha',
      'gamma',
      'delta',
      'omega',
      'beta'
    ])
  })
})

describe('libraryOrder', () => {
  it('keeps a known stored order and reads a missing or foreign one as Most used', () => {
    expect(libraryOrder('recentlyAdded')).toBe('recentlyAdded')
    expect(libraryOrder(null)).toBe('mostUsed')
    expect(libraryOrder('popular')).toBe('mostUsed')
  })
})

describe('matchesLibraryFilter', () => {
  type Row = Parameters<typeof matchesLibraryFilter>[1]
  const on: Row = { on: true, use: { kind: 'unused' }, pending: false }
  const off: Row = {
    on: false,
    use: { kind: 'counted', calls: 2, lastCall: ago(1) },
    pending: true
  }
  const unknown: Row = { on: true, use: { kind: 'unknown', agents: [] }, pending: false }

  it('reads In use as turned on somewhere and Not used in 30 days as no counted calls', () => {
    expect([on, off, unknown].map((row) => matchesLibraryFilter('all', row))).toEqual([
      true,
      true,
      true
    ])
    expect([on, off, unknown].map((row) => matchesLibraryFilter('inUse', row))).toEqual([
      true,
      false,
      true
    ])
    expect([on, off, unknown].map((row) => matchesLibraryFilter('notInUse', row))).toEqual([
      false,
      true,
      false
    ])
    expect([on, off, unknown].map((row) => matchesLibraryFilter('notUsed30', row))).toEqual([
      true,
      false,
      false
    ])
    expect([on, off, unknown].map((row) => matchesLibraryFilter('updates', row))).toEqual([
      false,
      true,
      false
    ])
  })
})
