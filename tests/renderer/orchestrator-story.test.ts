import { expect, it } from 'vitest'
import { eventLines } from '../../src/renderer/src/orchestrator-lines'
import { goalDoneText, sinceText } from '../../src/renderer/src/orchestrator-story'
import { newOrchestrator, type SinceSummary } from '../../src/shared/orchestrator/state'

const AT = '2026-11-16T09:00:00.000Z'

it('tells a finished goal with its tasks, time and what the author and the agents decided', () => {
  expect(
    goalDoneText('ENG-212 Dark mode', {
      tasks: 6,
      landing: 'main',
      minutes: 312,
      answeredByAuthor: 2,
      decidedByAgent: 1,
      remarksFixed: 5
    })
  ).toBe(
    'ENG-212 Dark mode is done: 6 tasks added to the project after 5h 12m. You answered 2 questions. I took my suggestion on 1 question nobody answered in time. Builders fixed 5 remarks from checks and tests.'
  )
})

it('leaves out what did not happen, and counts a quick goal as a minute', () => {
  expect(
    goalDoneText('Say hello', {
      tasks: 1,
      landing: 'main',
      minutes: 0,
      answeredByAuthor: 0,
      decidedByAgent: 0,
      remarksFixed: 0
    })
  ).toBe('Say hello is done: 1 task added to the project after 1m.')
})

const summary = (patch: Partial<SinceSummary>): SinceSummary => ({
  merged: [],
  landing: 'main',
  stuck: [],
  decidedByAgent: 0,
  goalsFinished: 0,
  needYou: 0,
  working: 0,
  asideForgotten: 0,
  leftoversRemoved: { 'ticket-closed': 0, 'in-main': 0 },
  ...patch
})

it('tells the end of the day, naming up to three tasks and counting the rest', () => {
  expect(
    sinceText(
      'evening',
      summary({
        merged: ['A', 'B', 'C', 'D', 'E'],
        goalsFinished: 1,
        stuck: ['F'],
        decidedByAgent: 2,
        needYou: 1,
        working: 2
      })
    )
  ).toBe(
    'End of the day. 5 tasks are added to the project: A, B, C and 2 more. 1 goal is done. Stuck: F. I took my suggestion on 2 questions nobody answered in time. 1 thing waits for you. 2 tasks are still at work.'
  )
})

it('greets the morning and tells only what is true', () => {
  expect(sinceText('morning', summary({ merged: ['A'], working: 1 }))).toBe(
    'Good morning. Since I last wrote: 1 task is added to the project: A. 1 task is still at work.'
  )
})

it('adds the tasks put aside for over two days', () => {
  expect(sinceText('morning', summary({ asideForgotten: 3 }))).toBe(
    'Good morning. Since I last wrote: 3 tasks have been put aside for over 2 days: delete them or keep them.'
  )
})

it('says how many leftovers went on their own, and why', () => {
  expect(
    sinceText('morning', summary({ leftoversRemoved: { 'ticket-closed': 1, 'in-main': 16 } }))
  ).toBe(
    'Good morning. Since I last wrote: 1 leftover removed: its ticket is closed. 16 leftovers removed: their work is already in main.'
  )
})

it('puts the finished goal and the summaries into the conversation', () => {
  const state = {
    ...newOrchestrator('p', []),
    goals: [
      {
        id: 'g1',
        text: 'Dark mode',
        source: { kind: 'words' as const },
        urgent: false,
        addedAt: AT,
        plan: { state: 'planned' as const }
      }
    ],
    log: [
      {
        type: 'goal-finished' as const,
        at: AT,
        goalId: 'g1',
        summary: {
          tasks: 1,
          landing: 'ready' as const,
          minutes: 5,
          answeredByAuthor: 0,
          decidedByAgent: 0,
          remarksFixed: 0
        },
        lessons: []
      },
      {
        type: 'since-summarised' as const,
        at: '2026-11-16T10:00:00.000Z',
        kind: 'morning' as const,
        summary: summary({ merged: ['A'], landing: 'pull' })
      }
    ]
  }
  expect(eventLines(state, new Date(AT)).map(({ text }) => text)).toEqual([
    'Dark mode is done: 1 task ready to send to GitHub after 5m.',
    'Good morning. Since I last wrote: 1 task is on GitHub and in your project: A.'
  ])
})
