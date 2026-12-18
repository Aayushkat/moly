import { describe, expect, it } from 'vitest'
import { carriedWork, chainOf, freedChains, orphanChains } from '../../../src/main/work/chain'
import { startWork } from '../../../src/main/work/work-items'
import type { SessionWork } from '../../../src/shared/types'
import { sessionOf } from '../../fixtures/session'

const work = (chain: string): SessionWork => ({ chain, items: [], unchecked: [] })

describe('session chains', () => {
  it('keys a chain by its first session, also after that session is gone', () => {
    expect(chainOf(sessionOf('a'))).toBe('a')
    expect(chainOf(sessionOf('b', { work: work('a') }))).toBe('a')
  })

  it('frees a chain only when no session left continues it', () => {
    const sessions = [
      sessionOf('a', { work: work('a'), supersededBy: 'b' }),
      sessionOf('b', { work: work('a') }),
      sessionOf('c')
    ]
    expect(freedChains(sessions, new Set(['a']))).toEqual([])
    expect(freedChains(sessions, new Set(['a', 'b']))).toEqual(['a'])
    expect(freedChains(sessions, new Set(['c']))).toEqual(['c'])
  })

  it('finds files whose whole chain is gone', () => {
    const sessions = [sessionOf('b', { work: work('a') }), sessionOf('c')]
    expect(orphanChains(['a', 'c', 'gone'], sessions)).toEqual(['gone'])
  })

  it('carries the flow and work items to a successor as a copy', () => {
    const predecessor = sessionOf('a', {
      skillFlow: { name: 'Build', skills: ['review'] },
      work: startWork(
        undefined,
        'a',
        { name: 'Build', skills: ['review'] },
        {
          title: 'Add a dark theme',
          ticket: 'ENG-20'
        }
      ).work
    })
    const carried = carriedWork(predecessor)
    expect(carried).toEqual({ skillFlow: predecessor.skillFlow, work: predecessor.work })
    expect(carried.work?.items[0]).toMatchObject({
      id: 'W1',
      title: 'Add a dark theme',
      ticket: 'ENG-20',
      state: 'building'
    })
    expect(carried.work).not.toBe(predecessor.work)
    expect(carriedWork(sessionOf('x'))).toEqual({})
  })
})

it('a successor of a checker session keeps checking the same step', () => {
  const checker = { chain: 'a', item: 'W1', step: 'review', reminders: 1 }
  expect(carriedWork(sessionOf('c', { checker }))).toEqual({ checker })
})
