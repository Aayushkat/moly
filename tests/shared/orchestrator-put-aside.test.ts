import { describe, expect, it } from 'vitest'
import { forgottenAside, putAsideBy } from '../../src/shared/orchestrator/put-aside'
import {
  newOrchestrator,
  STALL_REMEDIES,
  type OrchestratorState,
  type OrchestratorTask,
  type PutAsideWhy
} from '../../src/shared/orchestrator/state'

it('attributes putting aside and undoing a merge to the author', () => {
  expect(putAsideBy('author')).toBe('author')
  expect(putAsideBy('merge-undone')).toBe('author')
})

it.each(STALL_REMEDIES)('attributes a stalled task after %s to Moly', (reason) => {
  expect(putAsideBy({ reason })).toBe('moly')
})

describe('forgottenAside', () => {
  const day = 24 * 60 * 60 * 1000
  const now = new Date('2026-11-20T12:00:00.000Z')
  const ago = (days: number): string => new Date(now.getTime() - days * day).toISOString()
  type Aside = Pick<OrchestratorTask, 'id' | 'status' | 'putAside' | 'putAsideAt'>
  const aside = (id: string, putAsideAt: string, putAside: PutAsideWhy = 'author'): Aside => ({
    id,
    status: 'put-aside',
    putAside,
    putAsideAt
  })
  const board = (tasks: Aside[], asideKeptAt: string | null = null): OrchestratorState =>
    ({ ...newOrchestrator('p', []), tasks, asideKeptAt }) as unknown as OrchestratorState
  const idsOf = (state: OrchestratorState): string[] =>
    forgottenAside(state, now).map(({ id }) => id)

  it('lists what the author put aside over two days ago, and nothing of Moly or newer', () => {
    expect(
      idsOf(
        board([
          aside('old', ago(3)),
          aside('undone', ago(3), 'merge-undone'),
          aside('moly', ago(3), { reason: 'ask-why' }),
          aside('new', ago(1))
        ])
      )
    ).toEqual(['old', 'undone'])
  })

  it('leaves out what was over two days old at the last keep, but not what was younger', () => {
    const tasks = [aside('old', ago(5)), aside('younger', ago(3))]
    expect(idsOf(board(tasks, ago(2.5)))).toEqual(['younger'])
    expect(idsOf(board(tasks, ago(0.5)))).toEqual([])
  })
})
