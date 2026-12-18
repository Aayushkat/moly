import { describe, expect, it } from 'vitest'
import { reduceOrchestrator } from '../../src/shared/orchestrator/reducer'
import {
  newOrchestrator,
  type OrchestratorEvent,
  type OrchestratorState,
  type TaskMerge
} from '../../src/shared/orchestrator/state'
import {
  finishedGoals,
  goalSummary,
  keptLessons,
  lessonProposals,
  lessonRules,
  sinceDue,
  sinceSummary
} from '../../src/shared/orchestrator/summaries'
import { t } from '../../src/renderer/src/strings/t'
import { READY_BRANCH } from '../../src/shared/orchestrator/landing'
import { TASK_PLAN } from '../fixtures/orchestrator'

const NOW = new Date(2026, 10, 16, 20)
const at = (hour: number, minute = 0, day = 16): string =>
  new Date(2026, 10, day, hour, minute).toISOString()

function build(...events: OrchestratorEvent[]): OrchestratorState {
  return events.reduce(reduceOrchestrator, newOrchestrator('p', []))
}

const goalAdded = (time: string, id = 'g1'): OrchestratorEvent => ({
  type: 'goal-added',
  at: time,
  goal: { id, text: 'Dark mode', urgent: false, source: { kind: 'words' } }
})

const planned = (time: string, ...titles: string[]): OrchestratorEvent => ({
  type: 'tasks-planned',
  at: time,
  goalId: 'g1',
  tasks: titles.map((title) => ({ id: title, title, dependsOn: [], ...TASK_PLAN }))
})

const started = (time: string, taskId: string): OrchestratorEvent => ({
  type: 'task-started',
  at: time,
  taskId,
  molyTaskId: `m-${taskId}`
})

const merged = (time: string, taskId: string, checkRemarksFixed?: number): OrchestratorEvent => ({
  type: 'task-step-reached',
  at: time,
  taskId,
  step: 'merged',
  ...(checkRemarksFixed === undefined ? {} : { checkRemarksFixed })
})

const ids = (): (() => string) => {
  let n = 0
  return () => `lesson-${++n}`
}

// A goal of two tasks that took 5 hours: the tests failed twice on one, the author answered one
// question their own way and the agent took its suggestion on another.
function finishedState(): OrchestratorState {
  return build(
    goalAdded(at(9)),
    planned(at(9, 5), 'Store', 'Show'),
    started(at(9, 10), 'Store'),
    started(at(9, 10), 'Show'),
    { type: 'task-step-reached', at: at(10), taskId: 'Store', step: 'checking' },
    { type: 'task-round-failed', at: at(10, 5), taskId: 'Store' },
    { type: 'task-round-failed', at: at(10, 20), taskId: 'Store' },
    {
      type: 'question-asked',
      at: at(11),
      question: {
        id: 'q1',
        taskId: 'Store',
        text: 'Keep notes forever?',
        options: ['Yes', 'No'],
        suggested: 'Yes'
      }
    },
    { type: 'question-answered', at: at(11, 5), questionId: 'q1', answer: 'No', by: 'author' },
    {
      type: 'question-asked',
      at: at(11, 10),
      question: {
        id: 'q2',
        taskId: 'Show',
        text: 'Sort order?',
        options: ['Newest first'],
        suggested: 'Newest first'
      }
    },
    {
      type: 'question-answered',
      at: at(15),
      questionId: 'q2',
      answer: 'Newest first',
      by: 'timeout'
    },
    merged(at(13), 'Store', 2),
    merged(at(14), 'Show')
  )
}

describe('finishedGoals', () => {
  it('names a planned goal once every task is merged, and only until it is finished', () => {
    const state = finishedState()
    expect(finishedGoals(state).map(({ id }) => id)).toEqual(['g1'])
    const done = reduceOrchestrator(state, {
      type: 'goal-finished',
      at: at(14, 1),
      goalId: 'g1',
      summary: goalSummary(state, state.goals[0], at(14, 1)),
      lessons: []
    })
    expect(finishedGoals(done)).toEqual([])
  })

  it('leaves a goal with a task still at work, and a goal without tasks', () => {
    expect(finishedGoals(build(goalAdded(at(9))))).toEqual([])
    const open = build(
      goalAdded(at(9)),
      planned(at(9, 5), 'Store', 'Show'),
      merged(at(10), 'Store')
    )
    expect(finishedGoals(open)).toEqual([])
  })
})

describe('goalSummary', () => {
  it('counts tasks, time, who decided and what builders fixed', () => {
    const state = finishedState()
    expect(goalSummary(state, state.goals[0], at(14))).toEqual({
      tasks: 2,
      landing: 'main',
      minutes: 300,
      answeredByAuthor: 1,
      decidedByAgent: 1,
      remarksFixed: 4
    })
  })

  it('tells where the tasks went, and mixed when they went to different places', () => {
    const state = finishedState()
    expect(goalSummary(state, state.goals[0], at(14)).landing).toBe('main')
    const merge = (target: string): TaskMerge => ({
      branch: 'b',
      target,
      before: 'x',
      commit: 'y',
      tip: 'z',
      by: 'author'
    })
    const withTargets = (...targets: string[]): typeof state => ({
      ...state,
      tasks: state.tasks.map((task, index) => ({ ...task, merge: merge(targets[index]) }))
    })
    const ready = withTargets(READY_BRANCH, READY_BRANCH)
    expect(goalSummary(ready, ready.goals[0], at(14)).landing).toBe('ready')
    expect(sinceSummary(ready, NOW)?.landing).toBe('ready')
    const mixed = withTargets('main', READY_BRANCH)
    expect(goalSummary(mixed, mixed.goals[0], at(14)).landing).toBe('mixed')
    expect(sinceSummary(mixed, NOW)?.landing).toBe('mixed')
    const oneUnchanged = {
      ...ready,
      tasks: [{ ...ready.tasks[0], merge: undefined, noChange: true as const }, ready.tasks[1]]
    }
    expect(goalSummary(oneUnchanged, state.goals[0], at(14)).landing).toBe('ready')
    const noneChanged = {
      ...state,
      tasks: state.tasks.map((task) => ({ ...task, noChange: true as const }))
    }
    expect(goalSummary(noneChanged, state.goals[0], at(14)).landing).toBe('unchanged')
  })

  it('counts only the questions and rounds of its own tasks', () => {
    const state = reduceOrchestrator(finishedState(), {
      ...goalAdded(at(15), 'g2')
    })
    expect(goalSummary(state, byGoal(state, 'g2'), at(16))).toMatchObject({
      tasks: 0,
      answeredByAuthor: 0,
      decidedByAgent: 0,
      remarksFixed: 0
    })
  })
})

function byGoal(state: OrchestratorState, id: string): OrchestratorState['goals'][number] {
  const found = state.goals.find((goal) => goal.id === id)
  if (!found) throw new Error(`No goal ${id}`)
  return found
}

describe('lessonProposals', () => {
  it('proposes what the author chose over the suggestion and what the checks caught, not the failed tests', () => {
    const state = finishedState()
    expect(lessonProposals(state, state.goals[0], ids())).toEqual([
      {
        id: 'lesson-1',
        text: t('orchestrator.lesson.chose.text', {
          question: 'Keep notes forever?',
          answer: 'No'
        }),
        why: t('orchestrator.lesson.chose.why', { title: 'Store' })
      },
      {
        id: 'lesson-2',
        text: t('orchestrator.lesson.checks.text'),
        why: 'Checks found 2 remarks that builders then fixed'
      }
    ])
  })

  it('puts what the author refused first and offers at most three lessons', () => {
    const base = finishedState()
    const state = [
      {
        type: 'stop-raised',
        at: at(12),
        stop: { id: 's1', taskId: 'Show', reason: 'deleting-data', text: 'Delete old notes' }
      },
      { type: 'stop-resolved', at: at(12, 5), stopId: 's1', approved: false }
    ].reduce((current, event) => reduceOrchestrator(current, event as OrchestratorEvent), base)
    const proposals = lessonProposals(state, state.goals[0], ids())
    expect(proposals).toHaveLength(3)
    expect(proposals[0]).toMatchObject({
      text: t('orchestrator.lesson.refused.text', { what: 'Delete old notes' }),
      why: t('orchestrator.lesson.refused.why', { title: 'Show' })
    })
  })

  it('proposes nothing from an answer that took the suggestion, an approved stop or a clean run', () => {
    const state = build(
      goalAdded(at(9)),
      planned(at(9, 5), 'Store'),
      started(at(9, 10), 'Store'),
      {
        type: 'question-asked',
        at: at(10),
        question: {
          id: 'q1',
          taskId: 'Store',
          text: 'Sort?',
          options: ['Newest first'],
          suggested: 'Newest first'
        }
      },
      {
        type: 'question-answered',
        at: at(10, 5),
        questionId: 'q1',
        answer: 'Newest first',
        by: 'author'
      },
      merged(at(11), 'Store')
    )
    expect(lessonProposals(state, state.goals[0], ids())).toEqual([])
  })
})

describe('lessons in the state', () => {
  const finish = (state: OrchestratorState): OrchestratorState =>
    reduceOrchestrator(state, {
      type: 'goal-finished',
      at: at(14, 1),
      goalId: 'g1',
      summary: goalSummary(state, state.goals[0], at(14, 1)),
      lessons: lessonProposals(state, state.goals[0], ids())
    })

  it('holds the proposals until the author keeps or skips each, and never proposes them again', () => {
    const finished = finish(finishedState())
    expect(finished.goals[0].finishedAt).toBe(at(14, 1))
    expect(finished.lessons.map(({ status }) => status)).toEqual(['proposed', 'proposed'])
    const decided = reduceOrchestrator(
      reduceOrchestrator(finished, {
        type: 'lesson-decided',
        at: at(15),
        lessonId: 'lesson-1',
        kept: true
      }),
      { type: 'lesson-decided', at: at(15), lessonId: 'lesson-2', kept: false }
    )
    expect(decided.lessons.map(({ status }) => status)).toEqual(['kept', 'skipped'])
    expect(keptLessons(decided)).toEqual([finished.lessons[0].text])
    expect(lessonProposals(decided, decided.goals[0], ids()).map(({ text }) => text)).toEqual([])
  })

  it('refuses a lesson decided twice, an unknown lesson and a goal finished twice', () => {
    const finished = finish(finishedState())
    const kept = reduceOrchestrator(finished, {
      type: 'lesson-decided',
      at: at(15),
      lessonId: 'lesson-1',
      kept: true
    })
    expect(() =>
      reduceOrchestrator(kept, {
        type: 'lesson-decided',
        at: at(16),
        lessonId: 'lesson-1',
        kept: false
      })
    ).toThrow(t('errors.orchestrator.alreadyDecided'))
    expect(() =>
      reduceOrchestrator(kept, { type: 'lesson-decided', at: at(16), lessonId: 'nope', kept: true })
    ).toThrow(t('errors.unknown.lesson', { id: 'nope' }))
    expect(() => finish(finished)).toThrow(t('errors.orchestrator.alreadyFinished', { id: 'g1' }))
  })
})

describe('lessonRules', () => {
  it('leads the kept lessons with one line, and says nothing when none is kept', () => {
    expect(lessonRules([])).toEqual([])
    expect(lessonRules(['Run the tests', 'Ask first'])).toEqual([
      t('orchestrator.agent.lessons'),
      '- Run the tests',
      '- Ask first'
    ])
  })
})

describe('sinceDue', () => {
  const active = build(goalAdded(at(9, 0, 16)))

  it('is owed at the end of the day once it has passed, and not twice', () => {
    expect(sinceDue(active, new Date(2026, 10, 16, 17, 59), false)).toBeNull()
    expect(sinceDue(active, new Date(2026, 10, 16, 18, 0), false)).toBe('evening')
    const said = reduceOrchestrator(active, {
      type: 'since-summarised',
      at: at(18, 1),
      kind: 'evening',
      summary: {
        merged: [],
        landing: 'main',
        stuck: [],
        decidedByAgent: 0,
        goalsFinished: 0,
        needYou: 0,
        working: 0,
        asideForgotten: 0,
        leftoversRemoved: { 'ticket-closed': 0, 'in-main': 0 }
      }
    })
    expect(sinceDue(said, new Date(2026, 10, 16, 23, 0), true)).toBeNull()
  })

  it('is owed on the first open of the next morning, and only when the author opens it', () => {
    const said = { ...active, summarisedAt: at(18, 1) }
    expect(sinceDue(said, new Date(2026, 10, 17, 9, 0), false)).toBeNull()
    expect(sinceDue(said, new Date(2026, 10, 17, 9, 0), true)).toBe('morning')
  })

  it('gives the evening summary rather than a morning one when a day was missed until the evening', () => {
    expect(sinceDue(active, new Date(2026, 10, 18, 19, 0), true)).toBe('evening')
  })

  it('is owed nothing by an orchestrator that has done nothing yet', () => {
    expect(sinceDue(newOrchestrator('p', []), new Date(2026, 10, 16, 19, 0), true)).toBeNull()
  })
})

describe('sinceSummary', () => {
  const day = (): OrchestratorState =>
    build(
      goalAdded(at(9)),
      planned(at(9, 5), 'Store', 'Show', 'Say', 'Hello'),
      started(at(9, 10), 'Store'),
      started(at(9, 10), 'Show'),
      started(at(9, 10), 'Say'),
      started(at(9, 10), 'Hello'),
      merged(at(10), 'Store'),
      merged(at(11), 'Show'),
      { type: 'task-stuck', kind: 'other', at: at(12), taskId: 'Say' },
      {
        type: 'question-asked',
        at: at(12),
        question: { id: 'q', taskId: 'Hello', text: 'Which?', options: ['A'], suggested: 'A' }
      },
      { type: 'question-answered', at: at(16), questionId: 'q', answer: 'A', by: 'timeout' }
    )

  it('tells what was merged, what is stuck, what the agent decided and what waits', () => {
    expect(sinceSummary(day(), NOW)).toEqual({
      merged: ['Store', 'Show'],
      landing: 'main',
      stuck: ['Say'],
      decidedByAgent: 1,
      goalsFinished: 0,
      needYou: 1,
      working: 1,
      asideForgotten: 0,
      leftoversRemoved: { 'ticket-closed': 0, 'in-main': 0 }
    })
  })

  it('tells only what happened after the last summary, and nothing when nothing did', () => {
    const said = { ...day(), summarisedAt: at(17) }
    expect(sinceSummary(said, NOW)).toBeNull()
    const more = reduceOrchestrator(said, merged(at(17, 30), 'Hello'))
    expect(sinceSummary(more, NOW)).toMatchObject({
      merged: ['Hello'],
      stuck: [],
      decidedByAgent: 0
    })
  })

  it('counts the tasks put aside over two days ago that the author has not kept', () => {
    const aside = reduceOrchestrator(day(), {
      type: 'task-put-aside',
      at: at(9, 0, 13),
      taskId: 'Say'
    })
    expect(sinceSummary(aside, NOW)?.asideForgotten).toBe(1)
    const kept = reduceOrchestrator(aside, { type: 'aside-kept', at: at(10, 0, 16) })
    expect(sinceSummary(kept, NOW)?.asideForgotten).toBe(0)
  })

  it('gives a summary on its own when only forgotten put-aside tasks are left', () => {
    const quiet = build(
      goalAdded(at(9, 0, 10)),
      planned(at(9, 0, 10), 'Say'),
      started(at(9, 1, 10), 'Say'),
      { type: 'task-put-aside', at: at(9, 2, 10), taskId: 'Say' }
    )
    expect(sinceSummary({ ...quiet, summarisedAt: at(12, 0, 15) }, NOW)?.asideForgotten).toBe(1)
  })

  it('counts the leftovers that went on their own by why, and gives a summary for them alone', () => {
    const removed = reduceOrchestrator(
      build(goalAdded(at(9)), planned(at(9), 'Say'), started(at(9, 1), 'Say'), {
        type: 'task-put-aside',
        at: at(9, 2),
        taskId: 'Say'
      }),
      {
        type: 'leftovers-removed',
        at: at(10),
        reason: 'in-main',
        tasks: [{ taskId: 'Say', title: 'Say' }]
      }
    )
    expect(sinceSummary({ ...removed, summarisedAt: at(9, 30) }, NOW)?.leftoversRemoved).toEqual({
      'ticket-closed': 0,
      'in-main': 1
    })
  })

  it('leaves out a task that was stuck but carries on', () => {
    const state = reduceOrchestrator(day(), { type: 'task-retried', at: at(13), taskId: 'Say' })
    expect(sinceSummary(state, NOW)?.stuck).toEqual([])
  })
})
