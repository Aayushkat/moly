import { describe, expect, it } from 'vitest'
import {
  decidedByTimer,
  timerAnswer,
  dueQuestions,
  nextDeadline,
  questionDeadline,
  timeoutEvent
} from '../../src/shared/orchestrator/questions'
import { TASK_PLAN } from '../fixtures/orchestrator'
import {
  newOrchestrator,
  type OrchestratorQuestion,
  type OrchestratorSettings,
  type OrchestratorState
} from '../../src/shared/orchestrator/state'

// Local times, so quiet hours read the same in any time zone.
const local = (day: number, hours: number, minutes = 0): Date =>
  new Date(2026, 10, day, hours, minutes)
const iso = (day: number, hours: number, minutes = 0): string =>
  local(day, hours, minutes).toISOString()

type Timing = Pick<OrchestratorSettings, 'decideQuestionsAfterMinutes' | 'quietHours'>
const night: Timing = {
  decideQuestionsAfterMinutes: 4 * 60,
  quietHours: { from: '22:00', to: '08:00' }
}

const question = (
  id: string,
  askedAt: string,
  answer: OrchestratorQuestion['answer'] = null
): OrchestratorQuestion => ({
  id,
  taskId: `task-${id}`,
  text: 'Include the tool calls?',
  options: ['Only the messages', 'Messages and tool calls'],
  suggested: 'Only the messages',
  askedAt,
  answer
})

function orchestrator(
  questions: OrchestratorQuestion[],
  settings: Partial<OrchestratorSettings> = {}
): OrchestratorState {
  const state = newOrchestrator('p', [])
  return { ...state, questions, settings: { ...state.settings, ...settings } }
}

describe('questionDeadline', () => {
  it('runs out after the set time in the day', () => {
    expect(questionDeadline(iso(16, 10), night)).toEqual(local(16, 14))
  })

  it('stops the clock over quiet hours', () => {
    expect(questionDeadline(iso(16, 20), night)).toEqual(local(17, 10))
    expect(questionDeadline(iso(16, 21, 59), night)).toEqual(local(17, 11, 59))
  })

  it('starts the clock when quiet hours end for a question asked during them', () => {
    expect(questionDeadline(iso(16, 23), night)).toEqual(local(17, 12))
    expect(questionDeadline(iso(17, 3), night)).toEqual(local(17, 12))
  })

  it('counts a long wait across several days, and quiet hours that do not cross midnight', () => {
    expect(
      questionDeadline(iso(16, 10), { ...night, decideQuestionsAfterMinutes: 24 * 60 })
    ).toEqual(local(17, 20))
    const lunch: Timing = {
      decideQuestionsAfterMinutes: 120,
      quietHours: { from: '13:00', to: '14:00' }
    }
    expect(questionDeadline(iso(16, 12), lunch)).toEqual(local(16, 15))
  })

  it('runs day and night without quiet hours, and never runs out when questions wait for the author', () => {
    expect(questionDeadline(iso(16, 21), { ...night, quietHours: null })).toEqual(local(17, 1))
    expect(
      questionDeadline(iso(16, 21), { ...night, decideQuestionsAfterMinutes: null })
    ).toBeNull()
  })
})

describe('dueQuestions and nextDeadline', () => {
  const answered = { text: 'Only the messages', by: 'author' as const, at: iso(16, 11) }

  it('finds the open questions whose time ran out', () => {
    const state = orchestrator([
      question('old', iso(16, 9)),
      question('new', iso(16, 12)),
      question('done', iso(16, 8), answered)
    ])
    expect(dueQuestions(state, local(16, 13)).map(({ id }) => id)).toEqual(['old'])
    expect(dueQuestions(state, local(16, 16)).map(({ id }) => id)).toEqual(['old', 'new'])
    expect(
      dueQuestions(
        orchestrator(state.questions, { decideQuestionsAfterMinutes: null }),
        local(18, 0)
      )
    ).toEqual([])
  })

  it('lets no question of a task put aside run out of time', () => {
    const state = orchestrator([question('aside', iso(16, 9)), question('live', iso(16, 9))])
    state.tasks = [
      {
        ...TASK_PLAN,
        id: 'task-aside',
        title: 'a',
        goalId: 'g',
        dependsOn: [],
        molyTaskId: 'm',
        step: 'building',
        status: 'put-aside',
        putAside: 'author',
        waitsUntil: null
      }
    ]
    expect(dueQuestions(state, local(16, 16)).map(({ id }) => id)).toEqual(['live'])
    expect(nextDeadline([{ ...state, questions: [state.questions[0]] }])).toBeNull()
  })

  it('gives the soonest deadline of every orchestrator', () => {
    const first = orchestrator([question('a', iso(16, 12)), question('done', iso(16, 8), answered)])
    const second = orchestrator([question('b', iso(16, 11))])
    expect(nextDeadline([first, second])).toEqual(local(16, 15))
    expect(
      nextDeadline([
        orchestrator([question('c', iso(16, 9))], { decideQuestionsAfterMinutes: null })
      ])
    ).toBeNull()
    expect(nextDeadline([])).toBeNull()
  })
})

describe('timeoutEvent and decidedByTimer', () => {
  it('takes the suggested option, or the agent’s own choice when it offered none', () => {
    const at = iso(16, 14)
    expect(timeoutEvent(question('q', iso(16, 10)), 'Its own choice', at)).toEqual({
      type: 'question-answered',
      questionId: 'q',
      answer: 'Only the messages',
      by: 'timeout',
      at
    })
    expect(
      timeoutEvent(
        { ...question('q', iso(16, 10)), options: [], suggested: null },
        'Its own choice',
        at
      ).answer
    ).toBe('Its own choice')
  })

  it('marks a task one of whose questions the clock decided', () => {
    const at = iso(16, 14)
    const state = orchestrator([
      question('a', iso(16, 10), { text: 'Only the messages', by: 'timeout', at }),
      question('b', iso(16, 10), { text: 'Only the messages', by: 'author', at }),
      question('c', iso(16, 10))
    ])
    expect(decidedByTimer(state, 'task-a')).toBe(true)
    expect(decidedByTimer(state, 'task-b')).toBe(false)
    expect(decidedByTimer(state, 'task-c')).toBe(false)
    expect(timerAnswer(state, 'task-a')).toBe('Only the messages')
    expect(timerAnswer(state, 'task-b')).toBeNull()
    expect(timerAnswer(state, 'task-c')).toBeNull()
    state.questions.push({
      ...state.questions[0],
      id: 'later',
      answer: { text: 'Both', by: 'timeout', at }
    })
    expect(timerAnswer(state, 'task-a')).toBe('Both')
  })
})
