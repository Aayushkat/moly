import { describe, expect, it } from 'vitest'
import {
  finishedQueuedGoals,
  leftoverCandidates,
  lookupKeysToRead,
  subjectNamesWork,
  ticketIdsToRead
} from '../../src/shared/orchestrator/finished-goals'
import { reduceOrchestrator } from '../../src/shared/orchestrator/reducer'
import {
  newOrchestrator,
  type GoalSource,
  type OrchestratorEvent,
  type OrchestratorState
} from '../../src/shared/orchestrator/state'
import type { LinearState } from '../../src/shared/orchestrator/linear-work'
import { TASK_PLAN } from '../fixtures/orchestrator'

const at = '2026-11-16T09:00:00.000Z'

const ticket = (id: string, title = 'Title'): GoalSource => ({
  kind: 'ticket',
  ticket: { provider: 'linear', id, title, url: `u/${id}` }
})

function board(
  goals: Array<{ id: string; text: string; source?: GoalSource }>,
  extra: OrchestratorEvent[] = []
): OrchestratorState {
  const events: OrchestratorEvent[] = [
    ...goals.map(({ id, text, source }): OrchestratorEvent => ({
      type: 'goal-added',
      at,
      goal: { id, text, source: source ?? { kind: 'words' }, urgent: false }
    })),
    ...extra
  ]
  return events.reduce(reduceOrchestrator, newOrchestrator('p', []))
}

const none = new Map<string, string>()
const states = (...entries: Array<[string, string, string]>): Map<string, LinearState> =>
  new Map(entries.map(([id, name, type]) => [id, { name, type }]))

describe('finishedQueuedGoals', () => {
  it('picks a goal whose ticket is closed, with the ticket state', () => {
    const state = board([{ id: 'g', text: 'Title', source: ticket('M-1') }])
    expect(finishedQueuedGoals(state, states(['M-1', 'Done', 'completed']), none)).toEqual([
      { goalId: 'g', reason: 'ticket-closed', detail: 'Done' }
    ])
  })

  it('picks a goal whose ticket id or wave main has, with the commit', () => {
    const state = board([
      { id: 'a', text: 'Title', source: ticket('M-1') },
      { id: 'b', text: 'W7 · Words' }
    ])
    expect(
      finishedQueuedGoals(
        state,
        new Map(),
        new Map([
          ['M-1', 'abc'],
          ['W7', 'def']
        ])
      )
    ).toEqual([
      { goalId: 'a', reason: 'in-main', detail: 'abc' },
      { goalId: 'b', reason: 'in-main', detail: 'def' }
    ])
  })

  it('picks a text twin of a finished goal', () => {
    const state = board(
      [
        { id: 'done', text: 'W7 · Footer' },
        { id: 'twin', text: 'Footer', source: ticket('M-5', 'W7 · Footer') }
      ],
      [
        {
          type: 'tasks-planned',
          at,
          goalId: 'done',
          tasks: [{ id: 't', title: 't', dependsOn: [], ...TASK_PLAN }]
        },
        { type: 'task-step-reached', at, taskId: 't', step: 'merged' },
        {
          type: 'goal-finished',
          at,
          goalId: 'done',
          summary: {
            tasks: 1,
            landing: 'main',
            minutes: 1,
            answeredByAuthor: 0,
            decidedByAgent: 0,
            remarksFixed: 0
          },
          lessons: []
        }
      ]
    )
    const picked = finishedQueuedGoals(state, new Map(), none)
    expect(picked.map(({ goalId }) => goalId)).toEqual(['twin'])
  })

  it('leaves a goal with a task started, and a goal already dropped', () => {
    const state = board(
      [
        { id: 'g', text: 'Title', source: ticket('M-1') },
        { id: 'h', text: 'Other', source: ticket('M-2') }
      ],
      [
        {
          type: 'tasks-planned',
          at,
          goalId: 'g',
          tasks: [{ id: 't', title: 't', dependsOn: [], ...TASK_PLAN }]
        },
        { type: 'task-step-reached', at, taskId: 't', step: 'checking' },
        { type: 'goal-dropped', at, goalId: 'h', reason: 'in-main', detail: 'x' }
      ]
    )
    const closed = states(['M-1', 'Done', 'completed'], ['M-2', 'Done', 'completed'])
    expect(finishedQueuedGoals(state, closed, none)).toEqual([])
  })
})

describe('finishedQueuedGoals, where a goal only looks done', () => {
  it('keeps a goal whose ticket Linear says is open, whatever main has', () => {
    const state = board([{ id: 'g', text: 'Title', source: ticket('M-1') }])
    expect(
      finishedQueuedGoals(state, states(['M-1', 'Todo', 'unstarted']), new Map([['M-1', 'abc']]))
    ).toEqual([])
  })

  it('keeps a goal that only mentions the ticket of a finished goal', () => {
    const state = board(
      [
        { id: 'done', text: 'Footer', source: ticket('M-5', 'Footer') },
        { id: 'g', text: 'Follow up on M-5: the header' }
      ],
      [
        {
          type: 'tasks-planned',
          at,
          goalId: 'done',
          tasks: [{ id: 't', title: 't', dependsOn: [], ...TASK_PLAN }]
        },
        { type: 'task-step-reached', at, taskId: 't', step: 'merged' },
        {
          type: 'goal-finished',
          at,
          goalId: 'done',
          summary: {
            tasks: 1,
            landing: 'main',
            minutes: 1,
            answeredByAuthor: 0,
            decidedByAgent: 0,
            remarksFixed: 0
          },
          lessons: []
        }
      ]
    )
    expect(finishedQueuedGoals(state, new Map(), new Map())).toEqual([])
  })

  it('keeps a goal that only mentions a ticket in main', () => {
    const state = board([{ id: 'g', text: 'Follow up on M-5: the footer' }])
    expect(finishedQueuedGoals(state, new Map(), new Map([['M-5', 'abc']]))).toEqual([])
  })
})

describe('subjectNamesWork', () => {
  it('accepts a merge of a branch named for the key and a (KEY) suffix', () => {
    expect(subjectNamesWork("Merge branch 'eng-600-the-orchestrator'", 'ENG-600')).toBe(true)
    expect(subjectNamesWork('Show the footer (ENG-600)', 'ENG-600')).toBe(true)
    expect(subjectNamesWork("Merge branch 'w225-drops'", 'W225')).toBe(true)
  })

  it('refuses a merge into the ticket branch, a wave inside free text, a mention, and a longer number', () => {
    expect(subjectNamesWork("Merge branch 'main' into eng-600-the-orchestrator", 'ENG-600')).toBe(
      false
    )
    expect(subjectNamesWork('Merge feature/search: in waves W14 to W19', 'W14')).toBe(false)
    expect(subjectNamesWork('Follow up on ENG-600 later', 'ENG-600')).toBe(false)
    expect(subjectNamesWork("Merge branch 'eng-6001-x'", 'ENG-600')).toBe(false)
  })
})

describe('leftoverCandidates', () => {
  const finished = (goalId: string): OrchestratorEvent[] => [
    ...planned(goalId, 1),
    { type: 'task-step-reached', at, taskId: `${goalId}-0`, step: 'merged' },
    {
      type: 'goal-finished',
      at,
      goalId,
      summary: {
        tasks: 1,
        landing: 'main',
        minutes: 1,
        answeredByAuthor: 0,
        decidedByAgent: 0,
        remarksFixed: 0
      },
      lessons: []
    }
  ]
  function planned(goalId: string, count: number): OrchestratorEvent[] {
    const ids = Array.from({ length: count }, (_, index) => `${goalId}-${index}`)
    return [
      {
        type: 'tasks-planned',
        at,
        goalId,
        tasks: ids.map((id) => ({ id, title: id, dependsOn: [], ...TASK_PLAN }))
      },
      ...ids.map((taskId): OrchestratorEvent => ({
        type: 'task-started',
        at,
        taskId,
        molyTaskId: `moly-${taskId}`
      }))
    ]
  }
  const asideAll = (
    goalId: string,
    count: number,
    reason?: 'restart-checks'
  ): OrchestratorEvent[] => [
    ...planned(goalId, count),
    ...Array.from({ length: count }, (_, index): OrchestratorEvent => ({
      type: 'task-put-aside',
      at,
      taskId: `${goalId}-${index}`,
      ...(reason ? { reason } : {})
    }))
  ]

  // Sixteen leftovers of goals planned again, and one real task the stall watcher put aside.
  const leftovers = (): OrchestratorState =>
    board(
      [
        { id: 'a', text: 'Old A', source: ticket('ENG-575') },
        { id: 'b', text: 'Old B', source: ticket('ENG-576') },
        { id: 'c', text: 'W60 · Words goal' },
        { id: 'c2', text: 'W60 · Words goal, planned again' },
        { id: 'd', text: 'W61 · Another words goal' },
        { id: 'rail', text: 'Sidebar keeps its width', source: ticket('ENG-599') }
      ],
      [
        ...asideAll('a', 5),
        ...asideAll('b', 5),
        ...asideAll('c', 3),
        ...finished('c2'),
        ...asideAll('d', 3),
        ...asideAll('rail', 1, 'restart-checks')
      ]
    )

  it('picks every leftover with its reason and keeps a task whose ticket is open', () => {
    const state = leftovers()
    const ticketStates = states(
      ['ENG-575', 'Done', 'completed'],
      ['ENG-599', 'In Progress', 'started']
    )
    const picked = leftoverCandidates(
      state,
      ticketStates,
      new Map([
        ['ENG-576', 'abc1234'],
        ['W61', 'def5678']
      ])
    )
    expect(picked).toHaveLength(16)
    expect(
      picked.filter(({ reason }) => reason === 'ticket-closed').map(({ taskId }) => taskId)
    ).toEqual(['a-0', 'a-1', 'a-2', 'a-3', 'a-4'])
    expect(picked.some(({ taskId }) => taskId === 'rail-0')).toBe(false)
  })

  it('keeps a task whose ticket Linear says is open, whatever main has', () => {
    const ticketStates = states(['ENG-599', 'In Progress', 'started'])
    const picked = leftoverCandidates(leftovers(), ticketStates, new Map([['ENG-599', 'abc']]))
    expect(picked.some(({ taskId }) => taskId === 'rail-0')).toBe(false)
  })

  it('reads the tickets and keys of goals with a task put aside', () => {
    const state = leftovers()
    expect(ticketIdsToRead(state)).toEqual(['ENG-575', 'ENG-576', 'ENG-599'])
    expect(lookupKeysToRead(state)).toEqual(expect.arrayContaining(['ENG-599', 'W60', 'W61']))
  })

  it('leaves a task whose merge the author undid', () => {
    const state = leftovers()
    const undone = {
      ...state,
      tasks: state.tasks.map((entry) =>
        entry.id === 'a-0' ? { ...entry, putAside: 'merge-undone' as const } : entry
      )
    }
    const picked = leftoverCandidates(undone, states(['ENG-575', 'Done', 'completed']), none)
    expect(picked.map(({ taskId }) => taskId)).not.toContain('a-0')
  })

  it('leaves tasks that are not put aside', () => {
    const state = board([{ id: 'g', text: 'Title', source: ticket('M-1') }], planned('g', 1))
    expect(leftoverCandidates(state, states(['M-1', 'Done', 'completed']), none)).toEqual([])
  })
})
