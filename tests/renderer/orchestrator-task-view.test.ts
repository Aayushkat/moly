import { describe, expect, it } from 'vitest'
import {
  asideLine,
  doneLine,
  goalFoldsIntoTask,
  goalProgress,
  needLine,
  panelSections,
  taskAgent,
  taskKey,
  taskSteps,
  testsRanText,
  waitsFor,
  workLine
} from '../../src/renderer/src/orchestrator-task-view'
import {
  newOrchestrator,
  STALL_REMEDIES,
  type OrchestratorGoal,
  type OrchestratorState,
  type OrchestratorTask
} from '../../src/shared/orchestrator/state'
import { OPUS_RUN } from '../../src/shared/orchestrator/builders'
import { TASK_PLAN } from '../fixtures/orchestrator'
import { sessionOf } from '../fixtures/session'

const task = (patch: Partial<OrchestratorTask> = {}): OrchestratorTask => ({
  id: 't',
  goalId: 'g',
  title: 'Add hello',
  dependsOn: [],
  molyTaskId: 'm',
  step: 'building',
  status: 'running',
  waitsUntil: null,
  ...TASK_PLAN,
  ...patch
})

const goal = (patch: Partial<OrchestratorGoal> = {}): OrchestratorGoal => ({
  id: 'g',
  text: 'Say hello\n\nIn every window',
  source: { kind: 'words' },
  urgent: false,
  addedAt: '2026-11-16T09:00:00Z',
  plan: { state: 'planned' },
  ...patch
})

const state = (patch: Partial<OrchestratorState> = {}): OrchestratorState => ({
  ...newOrchestrator('p', []),
  ...patch
})

describe('panelSections', () => {
  const now = new Date('2026-11-18T12:00:00Z')
  const hoursAgo = (hours: number): string =>
    new Date(now.getTime() - hours * 3_600_000).toISOString()
  const ids = (tasks: OrchestratorTask[]): string[] => tasks.map(({ id }) => id)
  const working = (sections: ReturnType<typeof panelSections>): string[] =>
    ids(sections.working.goals.flatMap(({ items }) => items))
  const question = {
    id: 'q',
    taskId: 'asks',
    text: 'Include archived sessions?',
    options: ['No'],
    suggested: 'No',
    askedAt: hoursAgo(1),
    answer: null
  }

  it('puts what waits for the author in Needs you and the rest at work in Working', () => {
    const sections = panelSections(
      state({
        goals: [goal()],
        questions: [question],
        tasks: [
          task({ id: 'accept', step: 'ready', status: 'idle' }),
          task({ id: 'asks', status: 'needs-you' }),
          task({ id: 'stops', status: 'needs-you' }),
          task({ id: 'stuck', step: 'checking', status: 'stuck' }),
          task({ id: 'builds' }),
          task({ id: 'aside', status: 'put-aside', putAside: 'author' }),
          task({ id: 'stalled', status: 'put-aside', putAside: { reason: 'ask-why' } })
        ]
      }),
      now
    )
    expect(
      sections.needsYou.goals.flatMap(({ items }) => items).map(({ task, ask }) => [task.id, ask])
    ).toEqual([
      ['accept', { kind: 'accept' }],
      ['asks', { kind: 'answer', text: 'Include archived sessions?' }],
      ['stops', { kind: 'stop', text: null }],
      ['stuck', { kind: 'stuck' }],
      ['stalled', { kind: 'put-aside', reason: 'ask-why' }]
    ])
    expect(working(sections)).toEqual(['builds'])
    expect(ids(sections.putAside)).toEqual(['aside'])
  })

  it('moves a held goal and its unfinished tasks to On hold, and a resumed one waiting for a slot to Working', () => {
    const board = state({
      goals: [
        goal({ id: 'held', heldAt: hoursAgo(1) }),
        goal({ id: 'resumed' }),
        goal({
          id: 'planning',
          heldAt: hoursAgo(2),
          plan: { state: 'planning', plannerSessionId: null }
        })
      ],
      tasks: [
        task({
          id: 'landed',
          goalId: 'held',
          step: 'merged',
          status: 'idle',
          mergedAt: hoursAgo(3)
        }),
        task({ id: 'stopped', goalId: 'held', status: 'put-aside', putAside: 'held' }),
        task({ id: 'stuck', goalId: 'held', status: 'stuck' }),
        task({ id: 'next', goalId: 'held', step: 'planning', status: 'queued' }),
        task({ id: 'slot', goalId: 'resumed', status: 'put-aside', putAside: 'held' })
      ]
    })
    const sections = panelSections(board, now)
    expect(sections.onHold.map(({ id }) => id)).toEqual(['held', 'planning'])
    expect(sections.needsYou.goals).toEqual([])
    expect(sections.working.plans).toEqual([])
    expect(working(sections)).toEqual(['slot'])
    expect(ids(sections.putAside)).toEqual([])
    expect(sections.done.map(({ task }) => task.id)).toEqual(['landed'])
    expect(workLine(board.tasks[4], board)).toBe('Waits for a free slot')
  })

  it('asks to close or send back a ready task with no code changes, even one decided by the timer', () => {
    const noChangeFound = { reason: 'It was already there', at: hoursAgo(1) }
    const sections = panelSections(
      state({
        goals: [goal()],
        questions: [{ ...question, answer: { text: 'No', by: 'timeout', at: hoursAgo(2) } }],
        tasks: [
          task({ id: 'asks', step: 'ready', status: 'idle', noChangeFound }),
          task({
            id: 'aside',
            step: 'ready',
            status: 'put-aside',
            putAside: 'author',
            noChangeFound
          })
        ]
      }),
      now
    )
    expect(sections.needsYou.goals.flatMap(({ items }) => items).map(({ ask }) => ask)).toEqual([
      { kind: 'no-change', title: 'Add hello', reason: 'It was already there' }
    ])
    expect(ids(sections.putAside)).toEqual(['aside'])
  })

  it.each(STALL_REMEDIES)(
    'keeps a task Moly put aside for %s in Needs you as time passes',
    (reason) => {
      const board = state({
        goals: [goal()],
        tasks: [
          task({ id: 'stalled', step: 'ready', status: 'put-aside', putAside: { reason } }),
          task({ id: 'author', step: 'ready', status: 'put-aside', putAside: 'author' }),
          task({ id: 'undone', step: 'ready', status: 'put-aside', putAside: 'merge-undone' }),
          task({ id: 'legacy', status: 'put-aside' })
        ]
      })
      for (const at of [now, new Date(now.getTime() + 7 * 24 * 3_600_000)]) {
        const sections = panelSections(board, at)
        expect(
          sections.needsYou.goals
            .flatMap(({ items }) => items)
            .map(({ task, ask }) => [task.id, ask])
        ).toEqual([['stalled', { kind: 'put-aside', reason }]])
        expect(ids(sections.putAside)).toEqual(['author', 'undone', 'legacy'])
        expect(working(sections)).toEqual([])
      }
    }
  )

  it('keeps a plan waiting for Approve or failed in Needs you, and one being made in Working', () => {
    const sections = panelSections(
      state({
        goals: [
          goal({ id: 'planning', plan: { state: 'planning', plannerSessionId: null } }),
          goal({
            id: 'proposed',
            plan: { state: 'proposed', plannerSessionId: null, tasks: [] }
          }),
          goal({ id: 'failed', plan: { state: 'failed', reason: 'no-plan' } }),
          goal({ id: 'planned' })
        ]
      }),
      now
    )
    expect(sections.needsYou.plans.map(({ id }) => id)).toEqual(['proposed', 'failed'])
    expect(sections.working.plans.map(({ id }) => id)).toEqual(['planning'])
  })

  it('lists a dropped goal under its own section, not as a plan', () => {
    const dropped = goal({
      id: 'gone',
      plan: { state: 'planned' },
      dropped: { at: hoursAgo(1), reason: 'in-main', detail: 'abc1234' }
    })
    const sections = panelSections(state({ goals: [dropped] }), now)
    expect(sections.dropped.map(({ id }) => id)).toEqual(['gone'])
    expect(sections.working.plans).toEqual([])
  })

  it('orders Working: at work, then waiting for a reset, then queued', () => {
    const sections = panelSections(
      state({
        tasks: [
          task({ id: 'queued', step: 'planning', status: 'queued' }),
          task({ id: 'waits', status: 'waits-until', waitsUntil: hoursAgo(-2) }),
          task({ id: 'checks', step: 'checking', status: 'running' }),
          task({ id: 'offline', status: 'waits-connection' }),
          task({ id: 'builds' })
        ]
      }),
      now
    )
    expect(working(sections)).toEqual(['checks', 'builds', 'waits', 'offline', 'queued'])
  })

  it('lists the tasks of each section under their goal, goals in the order of their first task', () => {
    const sections = panelSections(
      state({
        goals: [goal({ id: 'a' }), goal({ id: 'b' })],
        tasks: [
          task({ id: 'a-queued', goalId: 'a', step: 'planning', status: 'queued' }),
          task({ id: 'b-builds', goalId: 'b' }),
          task({ id: 'a-builds', goalId: 'a' }),
          task({ id: 'b-accept', goalId: 'b', step: 'ready', status: 'idle' })
        ]
      }),
      now
    )
    expect(sections.working.goals.map(({ goal, items }) => [goal?.id, ids(items)])).toEqual([
      ['a', ['a-builds', 'a-queued']],
      ['b', ['b-builds']]
    ])
    expect(
      sections.needsYou.goals.map(({ goal, items }) => [goal?.id, items.map(({ task }) => task.id)])
    ).toEqual([['b', ['b-accept']]])
  })

  it('keeps a merged task in Recently done for 48 hours after it reached main', () => {
    const merged = (id: string, mergedAt?: string): OrchestratorTask =>
      task({ id, step: 'merged', status: 'idle', mergedAt })
    const sections = panelSections(
      state({
        tasks: [
          merged('later', hoursAgo(1)),
          merged('earlier', hoursAgo(47.9)),
          merged('gone', hoursAgo(48)),
          merged('unknown')
        ]
      }),
      now
    )
    const done = (at: Date): string[] =>
      panelSections(state({ tasks: sections.done.map(({ task }) => task) }), at).done.map(
        ({ task }) => task.id
      )
    expect(done(now)).toEqual(['earlier', 'later'])
    expect(done(new Date(now.getTime() + 3_600_000))).toEqual(['later'])
  })

  it('has nothing live once every task landed or was put aside', () => {
    const sections = panelSections(
      state({
        goals: [goal()],
        tasks: [
          task({ id: 'a', step: 'merged', status: 'idle', mergedAt: hoursAgo(1) }),
          task({ id: 'b', status: 'put-aside', putAside: 'author' })
        ]
      }),
      now
    )
    expect(sections.needsYou).toEqual({ plans: [], goals: [] })
    expect(sections.working).toEqual({ plans: [], goals: [] })
  })
})

describe('goalFoldsIntoTask', () => {
  it('matches the headline, including the plain summary instead of the original title', () => {
    const g = goal({ plainSummary: { line: 'Plain headline', details: 'Details' } })
    expect(goalFoldsIntoTask(state({ tasks: [task({ title: 'Plain headline' })] }), g)).toBe(true)
    expect(goalFoldsIntoTask(state({ tasks: [task({ title: 'Say hello' })] }), g)).toBe(false)
    expect(goalFoldsIntoTask(state({ tasks: [task({ title: 'Say hello' })] }), goal())).toBe(true)
  })

  it('requires exactly one task across all sections, ignoring tasks of other goals', () => {
    const only = task({ title: 'Say hello' })
    expect(goalFoldsIntoTask(state(), goal())).toBe(false)
    expect(goalFoldsIntoTask(state({ tasks: [only, task({ goalId: 'other' })] }), goal())).toBe(
      true
    )
    for (const status of ['needs-you', 'put-aside', 'running'] as const) {
      expect(
        goalFoldsIntoTask(state({ tasks: [only, task({ id: 'other', status })] }), goal())
      ).toBe(false)
    }
    expect(
      goalFoldsIntoTask(state({ tasks: [only, task({ id: 'merged', step: 'merged' })] }), goal())
    ).toBe(false)
  })
})

describe('goalProgress', () => {
  it('shows finished tasks, then those at work, as bars and says how many are at each step', () => {
    const tasks = [
      task({ id: 'a', step: 'merged', status: 'idle' }),
      task({ id: 'b' }),
      task({ id: 'c' }),
      task({ id: 'd', step: 'checking' }),
      task({ id: 'e', step: 'planning', status: 'queued' }),
      task({ id: 'f', goalId: 'other' })
    ]
    expect(goalProgress(state({ tasks }), 'g', tasks[1])).toEqual({
      bars: ['done', 'running', 'running', 'running', 'pending'],
      where: '1 of 5 · 2 building and 1 checking'
    })
  })

  it('says where the lead task of the section is when nothing runs', () => {
    const queued = task({ id: 'queued', step: 'planning', status: 'queued' })
    const asks = task({ id: 'asks', status: 'needs-you' })
    const tasks = [queued, asks]
    expect(goalProgress(state({ tasks }), 'g', asks).where).toBe('0 of 2 · needs you')
    expect(goalProgress(state({ tasks }), 'g', queued).where).toBe('0 of 2 · queued')
  })
})

describe('row lines', () => {
  const now = new Date('2026-11-18T12:00:00')

  it('says what a task at work is doing now', () => {
    const orchestrator = state()
    const line = (patch: Partial<OrchestratorTask>): string => workLine(task(patch), orchestrator)
    expect(line({})).toBe('Building')
    expect(
      line({ step: 'checking', check: { phase: 'tests', failedRounds: 1, extraRounds: 0 } })
    ).toBe('Running the tests · round 2')
    expect(line({ status: 'waits-until', waitsUntil: '2026-11-18T14:00:00' })).toBe(
      'Waits · continues at 14:00'
    )
    expect(line({ step: 'planning', status: 'queued' })).toBe('Queued')
    expect(line({ step: 'ready', status: 'idle' })).toBe('Ready · merges on its own')
  })

  it('adds the last automatic try while the task is checking, not once it is ready', () => {
    const orchestrator = state()
    const tried: Partial<OrchestratorTask> = {
      autoTries: 1,
      lastAutoTry: { cause: 'main-moved', at: '2026-11-18T11:00:00Z' }
    }
    expect(workLine(task({ step: 'checking', ...tried }), orchestrator)).toBe(
      'Checking · Tried again by itself after main moved on (1 of 2)'
    )
    expect(workLine(task({ step: 'ready', status: 'idle', ...tried }), orchestrator)).toBe(
      'Ready · merges on its own'
    )
  })

  describe('merge queue', () => {
    const settings = { ...state().settings, mergeOnItsOwn: true }
    const ready = { step: 'ready', status: 'idle' } as const

    it('numbers every ready task that waits for no one in the merge queue, and leaves Accept to those that wait for the author', () => {
      const head = task({ id: 'a', title: 'Store notes', ...ready, readyAt: '2026-11-18T11:00:00' })
      const behind = task({ id: 'b', ...ready, readyAt: '2026-11-18T11:30:00' })
      const untested = task({ id: 'c', ...ready, untested: true })
      const orchestrator = state({ settings, tasks: [behind, head, untested] })
      expect(workLine(head, orchestrator)).toBe('Ready · in merge queue (#1)')
      expect(workLine(behind, orchestrator)).toBe('Ready · in merge queue (#2)')
      expect(waitsFor(behind, orchestrator, null)).toBe('In merge queue (#2)')
      expect(taskSteps(behind, orchestrator).at(-1)).toMatchObject({ text: 'In merge queue (#2)' })
      expect(waitsFor(untested, orchestrator, null)).toBe('Your Accept')
    })

    it('puts a task testing again after taking main in at the head, and one resolving a conflict says so', () => {
      const check = { phase: 'tests' as const, failedRounds: 0, extraRounds: 0 }
      const head = task({
        id: 'a',
        title: 'Store notes',
        step: 'checking',
        status: 'running',
        check: { ...check, mergeRetest: { target: 'main' } }
      })
      const behind = task({ id: 'b', ...ready })
      const orchestrator = state({ settings, tasks: [head, behind] })
      expect(workLine(head, orchestrator)).toBe(
        'Took in main · running its tests again before it merges'
      )
      expect(workLine(behind, orchestrator)).toBe('Ready · in merge queue (#2)')
      expect(waitsFor(head, orchestrator, null)).toBe('Nothing')
      const resolving = task({
        id: 'c',
        step: 'checking',
        status: 'running',
        check: { ...check, phase: 'fixing', resolving: { target: 'main', commit: 'abc' } }
      })
      expect(workLine(resolving, orchestrator)).toBe('Resolving a conflict with main')
    })

    it('says what a ready task blocked by an unfinished task waits for, not that it merges on its own', () => {
      const base = task({ id: 'x', title: 'Store notes', step: 'building', status: 'running' })
      const blocked = task({ id: 'b', ...ready, dependsOn: ['x'] })
      const orchestrator = state({ settings, tasks: [base, blocked] })
      expect(workLine(blocked, orchestrator)).toBe('Ready · waits for Store notes to merge first')
      expect(waitsFor(blocked, orchestrator, null)).toBe('Store notes to finish first')
    })

    it('says how many others each task under test is tested with, and counts the rest after the batch', () => {
      const [a, b, c] = ['a', 'b', 'c'].map((id) => task({ id, title: `Task ${id}`, ...ready }))
      const outside = task({ id: 'd', ...ready, readyAt: '2026-11-18T11:30:00' })
      const orchestrator = state({
        settings,
        tasks: [a, b, c, outside],
        mergeBatch: { taskIds: ['a', 'b', 'c'], target: 'main', base: 'x', pending: [] }
      })
      for (const member of [a, b, c]) {
        expect(workLine(member, orchestrator)).toBe(
          'Ready · in merge queue · tested together with 2 others'
        )
        expect(waitsFor(member, orchestrator, null)).toBe(
          'In merge queue · tested together with 2 others'
        )
        expect(taskSteps(member, orchestrator).at(-1)).toMatchObject({
          text: 'In merge queue · tested together with 2 others'
        })
      }
      expect(workLine(outside, orchestrator)).toBe('Ready · in merge queue (#4)')
    })

    it('stops counting the tasks of a batch that already landed, as the places behind it do', () => {
      const landed = task({ id: 'a', step: 'merged', status: 'idle' })
      const [b, c, d] = ['b', 'c', 'd'].map((id) => task({ id, ...ready }))
      const orchestrator = state({
        settings,
        tasks: [landed, b, c, d],
        mergeBatch: { taskIds: ['a', 'b', 'c'], target: 'main', base: 'x', pending: [] }
      })
      expect(workLine(b, orchestrator)).toBe(
        'Ready · in merge queue · tested together with 1 other'
      )
      expect(workLine(d, orchestrator)).toBe('Ready · in merge queue (#3)')
    })

    it('does not show the tasks of a half waiting after a split as testing', () => {
      const [a, b, c, d] = ['a', 'b', 'c', 'd'].map((id) => task({ id, ...ready }))
      const orchestrator = state({
        settings,
        tasks: [a, b, c, d],
        mergeBatch: { taskIds: ['a', 'b'], target: 'main', base: 'x', pending: [['c', 'd']] }
      })
      expect(workLine(a, orchestrator)).toBe(
        'Ready · in merge queue · tested together with 1 other'
      )
      expect(workLine(c, orchestrator)).toBe('Ready · in merge queue (#3)')
      expect(workLine(d, orchestrator)).toBe('Ready · in merge queue (#4)')
      expect(waitsFor(d, orchestrator, null)).toBe('In merge queue (#4)')
    })

    it('puts a lone ready task first in line, and claims no queue when the autopilot does not merge', () => {
      const one = task({ id: 'a', ...ready })
      expect(workLine(one, state({ settings, tasks: [one] }))).toBe('Ready · in merge queue (#1)')
      const other = task({ id: 'b', ...ready })
      const manual = state({ tasks: [one, other] })
      expect(waitsFor(other, manual, null)).toBe('Your Accept')
    })
  })

  it('says what a task in Needs you asks of the author', () => {
    expect(needLine({ kind: 'answer', text: 'Include archived sessions?' })).toBe(
      'Asks: Include archived sessions?'
    )
    expect(needLine({ kind: 'stop', text: 'The change touches .env' })).toBe(
      'Stopped: The change touches .env'
    )
    expect(needLine({ kind: 'accept' })).toBe('Ready · waits for your Accept')
    expect(
      needLine({ kind: 'no-change', title: 'Add hello', reason: 'It was already there' })
    ).toBe('No code changes in Add hello. The builder says: It was already there')
  })

  it('says who merged a done task, when, and when it leaves', () => {
    const merge = { branch: 'b', target: 'main', before: 'a', commit: 'c', tip: 'd' }
    expect(
      doneLine(
        task({ step: 'merged', status: 'idle', merge: { ...merge, by: 'author' } }),
        '2026-11-18T09:30:00',
        now
      )
    ).toEqual({ by: 'Accepted', when: '09:30 · leaves Fri 09:30' })
  })

  it.each([
    ['2026-11-18T09:30:00.000Z', 'just now'],
    ['2026-11-18T09:29:00.000Z', '1 minute ago'],
    ['2026-11-18T09:28:00.000Z', '2 minutes ago'],
    ['2026-11-18T08:30:00.000Z', '1 hour ago'],
    ['2026-11-18T07:30:00.000Z', '2 hours ago'],
    ['2026-11-17T09:30:00.000Z', '1 day ago'],
    ['2026-11-16T09:30:00.000Z', '2 days ago']
  ])('says who put it aside and when, using the supplied clock (%s)', (putAsideAt, when) => {
    expect(
      asideLine(
        task({ status: 'put-aside', putAside: 'author', putAsideAt }),
        new Date('2026-11-18T09:30:00.000Z')
      )
    ).toBe(`You put it aside · ${when}`)
  })

  it('attributes an undone merge to the author and keeps missing times unknown', () => {
    expect(asideLine(task({ status: 'put-aside', putAside: 'merge-undone' }), now)).toBe(
      'You put it aside'
    )
    expect(asideLine(task({ status: 'put-aside' }), now)).toBe('You put it aside')
    expect(
      asideLine(task({ status: 'put-aside', putAside: { reason: 'restart-checks' } }), now)
    ).toBe('Moly put it aside')
  })

  it('names the ticket a task came from', () => {
    const ticket = goal({
      source: {
        kind: 'ticket',
        ticket: { provider: 'linear', id: 'ENG-212', title: 'Runs', url: 'u' }
      }
    })
    expect(taskKey(state({ goals: [ticket] }), task())).toBe('ENG-212')
    expect(taskKey(state({ goals: [goal()] }), task())).toBeNull()
  })
})

describe('taskSteps', () => {
  it('says what the current step does and marks the steps before it done', () => {
    expect(
      taskSteps(
        task({ step: 'checking', check: { phase: 'fixing', failedRounds: 1, extraRounds: 0 } }),
        state()
      )
    ).toEqual([
      { step: 'planning', name: 'Planning', glyph: 'done', text: 'Done' },
      { step: 'building', name: 'Building', glyph: 'done', text: 'Done' },
      { step: 'checking', name: 'Checking', glyph: 'running', text: 'Fixing · round 2' },
      { step: 'ready', name: 'Ready', glyph: 'idle', text: null }
    ])
  })

  it('names the state of a task that is not at work', () => {
    expect(taskSteps(task({ step: 'building', status: 'put-aside' }), state())[1]).toEqual({
      step: 'building',
      name: 'Building',
      glyph: 'idle',
      text: 'Put aside'
    })
  })

  it('does not repeat the step name as its result', () => {
    expect(taskSteps(task({ step: 'ready', status: 'idle' }), state())[3]).toEqual({
      step: 'ready',
      name: 'Ready',
      glyph: 'done',
      text: null
    })
    expect(taskSteps(task(), state())[1].text).toBeNull()
    expect(
      taskSteps(
        task({ step: 'checking', check: { phase: 'checks', failedRounds: 0, extraRounds: 0 } }),
        state()
      )[2].text
    ).toBeNull()
  })
})

describe('waitsFor', () => {
  const settings = newOrchestrator('p', []).settings
  const now = new Date('2026-11-18T12:00:00')

  it('names the tasks still to finish, in the words of where work goes, or the free slot', () => {
    const tasks = [
      task({ id: 'a', title: 'Store notes', step: 'merged', status: 'idle' }),
      task({ id: 'b', title: 'Show notes' }),
      task({
        id: 'c',
        title: 'Say hello',
        dependsOn: ['a', 'b'],
        step: 'planning',
        status: 'queued'
      })
    ]
    const orchestrator = state({ tasks })
    expect(waitsFor(tasks[2], orchestrator, false)).toBe('Show notes to be added to the project')
    expect(waitsFor(tasks[2], orchestrator, true)).toBe('Show notes to be ready to send to GitHub')
    expect(waitsFor(tasks[2], orchestrator, null)).toBe('Show notes to finish first')
    expect(waitsFor({ ...tasks[2], dependsOn: ['a'] }, orchestrator, null)).toBe(
      'Room for another task · Auto runs one task per core, up to 90% of this machine’s cores'
    )
    const unlimited = state({ settings: { ...state().settings, tasksAtOnce: null } })
    expect(waitsFor({ ...tasks[2], dependsOn: ['a'] }, unlimited, null)).toBe(
      'Starts as soon as the Mac has room'
    )
  })

  it('names what the author owes it', () => {
    const orchestrator = state()
    expect(waitsFor(task({ status: 'needs-you' }), orchestrator, null)).toBe('Your answer')
    expect(waitsFor(task({ step: 'ready', status: 'idle' }), orchestrator, null)).toBe(
      'Your Accept'
    )
    expect(
      waitsFor(
        task({ step: 'ready', status: 'idle' }),
        state({ settings: { ...settings, mergeOnItsOwn: true } }),
        null
      )
    ).toBe('Nothing')
    expect(
      waitsFor(
        task({
          step: 'ready',
          status: 'idle',
          noChangeFound: { reason: 'It was already there', at: now.toISOString() }
        }),
        orchestrator,
        null
      )
    ).toBe('You: close it as done, or send it back')
    expect(waitsFor(task(), orchestrator, null)).toBe('Nothing')
  })
})

describe('testsRanText', () => {
  it('names the typecheck and the related tests a task ran', () => {
    expect(testsRanText({ typecheck: true, tests: 'related', passed: true })).toBe(
      'typecheck · related tests · passed'
    )
  })

  it('says why the whole suite ran', () => {
    expect(
      testsRanText({
        typecheck: true,
        tests: 'all',
        reason: { kind: 'shared-file', file: 'package.json' },
        passed: false
      })
    ).toBe('typecheck · all — the task changes package.json · failed')
    expect(
      testsRanText({ typecheck: false, tests: 'all', reason: { kind: 'setting' }, passed: true })
    ).toBe('all, as set in settings · passed')
  })

  it("says when the red run's failed tests or the unsteady test ran after them", () => {
    expect(testsRanText({ typecheck: true, tests: 'related', rerun: 'failed', passed: true })).toBe(
      'typecheck · related tests · the tests the full run failed · passed'
    )
    expect(testsRanText({ typecheck: false, tests: 'none', rerun: 'steady', passed: false })).toBe(
      'the unsteady test 5 times · failed'
    )
  })

  it('leaves out the tests when the typecheck failed first', () => {
    expect(testsRanText({ typecheck: true, tests: 'none', passed: false })).toBe(
      'typecheck · failed'
    )
  })
})

describe('taskAgent', () => {
  const opusTask = task({ builder: OPUS_RUN })

  it("shows the builder session's model and effort as its picker names them", () => {
    const builder = sessionOf('b', { agent: 'claude', modelName: 'Opus 5.5', effortName: 'High' })
    expect(taskAgent(opusTask, 'b', builder)).toEqual({
      agent: 'claude',
      label: 'Opus 5.5 · High',
      started: true
    })
    expect(taskAgent(opusTask, 'b', { ...builder, effortName: null }).label).toBe('Opus 5.5')
  })

  it('shows the routed builder, not started, before its session exists or reports a model', () => {
    expect(taskAgent(opusTask, undefined, undefined)).toEqual({
      agent: 'claude',
      label: 'Opus',
      started: false
    })
    const silent = sessionOf('b', { agent: 'claude', modelName: null, effortName: null })
    expect(taskAgent(opusTask, 'b', silent)).toEqual({
      agent: 'claude',
      label: 'Opus',
      started: true
    })
    expect(taskAgent(opusTask, 'b', { ...silent, effortName: 'High' }).label).toBe('Opus')
  })

  it('keeps a builder whose session was closed after it ran started', () => {
    expect(taskAgent(opusTask, 'b', undefined).started).toBe(true)
    expect(taskAgent({ ...opusTask, step: 'merged' }, undefined, undefined).started).toBe(true)
  })

  it('shows the agent that took the task over after a limit, not the one routed', () => {
    const codex = sessionOf('b', { agent: 'codex', modelName: 'gpt-5.5', effortName: 'Medium' })
    expect(taskAgent(opusTask, 'b', codex)).toEqual({
      agent: 'codex',
      label: 'gpt-5.5 · Medium',
      started: true
    })
    const silent = sessionOf('b', { agent: 'codex', modelName: null, effortName: null })
    expect(taskAgent(opusTask, 'b', silent).label).toBe('Codex')
  })
})
