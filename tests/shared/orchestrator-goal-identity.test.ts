import { describe, expect, it } from 'vitest'
import { duplicateOf, goalKeys } from '../../src/shared/orchestrator/goal-identity'
import type { GoalSource, OrchestratorGoal } from '../../src/shared/orchestrator/state'

const ticket = (id: string, title: string): GoalSource => ({
  kind: 'ticket',
  ticket: { provider: 'linear', id, title, url: `https://linear.app/x/issue/${id}` }
})

const goal = (text: string, more: Partial<OrchestratorGoal> = {}): OrchestratorGoal => ({
  id: text,
  text,
  source: { kind: 'words' },
  urgent: false,
  addedAt: '2026-11-17T09:00:00.000Z',
  plan: { state: 'planning', plannerSessionId: null },
  ...more
})

describe('goalKeys', () => {
  it('takes the ticket from its source, a key mentioned on the title line, and the W number', () => {
    expect(goalKeys('Done goals', ticket('ENG-562', 'W45 · Done goals'))).toEqual({
      ticket: 'ENG-562',
      mentioned: null,
      wave: 'W45'
    })
    expect(goalKeys('\nBuild ENG-541 for W43\n\nSee W12.')).toEqual({
      ticket: null,
      mentioned: 'ENG-541',
      wave: 'W43'
    })
  })

  it('reads nothing from the body, where other work is quoted as a reference', () => {
    expect(goalKeys('Add hello\n\nLike W45 and ENG-562 did.')).toEqual({
      ticket: null,
      mentioned: null,
      wave: null
    })
  })
})

describe('duplicateOf', () => {
  it('finds a goal with the same ticket', () => {
    const there = goal('Print it', { source: ticket('ENG-562', 'Print it') })
    expect(duplicateOf([there], { text: 'ENG-562 again' })).toEqual({
      goal: there,
      state: 'planning'
    })
  })

  it('finds a goal with the same W number, also a finished one', () => {
    const there = goal('W45 · Done goals', {
      plan: { state: 'planned' },
      finishedAt: '2026-11-17T12:00:00.000Z'
    })
    expect(
      duplicateOf([there], { text: 'Done goals', source: ticket('ENG-562', 'W45 · Done goals') })
    ).toEqual({ goal: there, state: 'finished' })
  })

  it('says a planned goal still at work is building', () => {
    const there = goal('W45 · Done goals', { plan: { state: 'planned' } })
    expect(duplicateOf([there], { text: 'W45 again' })?.state).toBe('building')
  })

  it('lets two goals that mention the same key-like word through, when no ticket has it', () => {
    const there = goal('Fix UTF-8 in file names')
    expect(duplicateOf([there], { text: 'Show UTF-8 in titles' })).toBeNull()
    expect(duplicateOf([there], { text: 'Fix', source: ticket('ENG-9', 'UTF-8 names') })).toBeNull()
  })

  it('tells W12 from W120, and lets a goal with no keys through', () => {
    const there = goal('W120 · Something')
    expect(duplicateOf([there], { text: 'W12 · Other' })).toBeNull()
    expect(duplicateOf([there], { text: 'Add hello' })).toBeNull()
  })
})
