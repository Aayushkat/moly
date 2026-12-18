import { describe, expect, it } from 'vitest'
import {
  CODEX_RUN,
  defaultWhoBuilds,
  OPUS_RUN,
  SONNET_RUN
} from '../../src/shared/orchestrator/builders'
import {
  approveEvent,
  approvedTasks,
  checkPlan,
  planEvents,
  plannedTasks,
  releasedPlans,
  type DraftTask
} from '../../src/shared/orchestrator/plan'
import { reduceOrchestrator } from '../../src/shared/orchestrator/reducer'
import {
  newOrchestrator,
  type OrchestratorEvent,
  type OrchestratorState,
  type ProposedTask
} from '../../src/shared/orchestrator/state'
import { t } from '../../src/renderer/src/strings/t'

const at = '2026-11-16T09:00:00.000Z'

const draft = (id: string, after: string[] = [], complexity = 3): DraftTask => ({
  id,
  title: `Task ${id}`,
  outcome: `You see ${id}`,
  approach: 'Plainly',
  risks: [],
  complexity,
  after
})

const order = (tasks: DraftTask[]): string[] | string[][] => {
  const checked = checkPlan(tasks)
  return 'ordered' in checked ? checked.ordered.map(({ id }) => id) : [checked.problems]
}

function counter(): () => string {
  let n = 0
  return () => `task-${++n}`
}

describe('checking a plan before it is used', () => {
  it('puts every task after the tasks it waits on and keeps the planner order otherwise', () => {
    expect(order([draft('a'), draft('b'), draft('c')])).toEqual(['a', 'b', 'c'])
    expect(order([draft('ui', ['store']), draft('docs'), draft('store')])).toEqual([
      'docs',
      'store',
      'ui'
    ])
  })

  it('refuses tasks that wait on each other in a circle, naming the circle', () => {
    expect(order([draft('a', ['c']), draft('b', ['a']), draft('c', ['b']), draft('d')])).toEqual([
      [t('orchestrator.agent.planner.refused.circle', { tasks: 'a → c → b → a' })]
    ])
    expect(order([draft('a', ['a'])])).toEqual([
      [t('orchestrator.agent.planner.refused.circle', { tasks: 'a → a' })]
    ])
  })

  it('finds the circle behind a task that only waits on it', () => {
    expect(order([draft('late', ['x']), draft('x', ['y']), draft('y', ['x'])])).toEqual([
      [t('orchestrator.agent.planner.refused.circle', { tasks: 'x → y → x' })]
    ])
  })

  it('refuses a dependency on a task the plan does not have, and an id used twice', () => {
    expect(order([draft('a', ['ghost']), draft('a')])).toEqual([
      [
        t('orchestrator.agent.planner.refused.repeated', { id: 'a' }),
        t('orchestrator.agent.planner.refused.unknown', { task: 'a', id: 'ghost' })
      ]
    ])
  })
})

describe('a checked plan as the engine plans it', () => {
  it('gives the tasks ids of their own and builders by the rule', () => {
    const tasks = plannedTasks(
      [draft('store', [], 8), draft('ui', ['store'], 5), draft('copy', ['ui', 'store'], 2)],
      defaultWhoBuilds([]),
      counter()
    )
    expect(tasks).toEqual([
      expect.objectContaining({ id: 'task-1', dependsOn: [], builder: OPUS_RUN, complexity: 8 }),
      expect.objectContaining({ id: 'task-2', dependsOn: ['task-1'], builder: SONNET_RUN }),
      expect.objectContaining({
        id: 'task-3',
        title: 'Task copy',
        outcome: 'You see copy',
        dependsOn: ['task-2', 'task-1'],
        builder: CODEX_RUN
      })
    ])
  })
})

function proposedState(...tasks: ProposedTask[]): OrchestratorState {
  const events: OrchestratorEvent[] = [
    { type: 'settings-changed', at, settings: { autopilot: 'ask-me' } },
    {
      type: 'goal-added',
      at,
      goal: { id: 'g', text: 'Goal', source: { kind: 'words' }, urgent: false }
    },
    { type: 'planner-started', at, goalId: 'g', sessionId: 'planner' },
    { type: 'plan-proposed', at, goalId: 'g', tasks },
    ...tasks
      .filter(({ dropped }) => dropped)
      .map(({ id }): OrchestratorEvent => ({
        type: 'plan-task-dropped',
        at,
        goalId: 'g',
        taskId: id,
        dropped: true
      }))
  ]
  return events.reduce(reduceOrchestrator, newOrchestrator('p', []))
}

const proposed = (id: string, dependsOn: string[] = [], dropped = false): ProposedTask => ({
  ...plannedTasks([draft(id)], defaultWhoBuilds([]), () => id)[0],
  dependsOn,
  dropped
})

describe('a plan the planner gives', () => {
  const summary = { line: 'You see it', details: 'Here is why.' }
  const tasks = plannedTasks([draft('a')], defaultWhoBuilds([]), counter())
  const full = newOrchestrator('p', [])

  it('is used at once on full autopilot and waits for Approve in Ask me', () => {
    expect(planEvents(full, 'g', tasks, { checked: false, summary, at, newId: counter() })).toEqual(
      [{ type: 'tasks-planned', at, goalId: 'g', tasks, plainSummary: summary }]
    )
    const askMe = { ...full, settings: { ...full.settings, autopilot: 'ask-me' as const } }
    expect(
      planEvents(askMe, 'g', tasks, { checked: { priorItem: null }, summary, at, newId: counter() })
    ).toEqual([{ type: 'plan-proposed', at, goalId: 'g', tasks, plainSummary: summary }])
  })

  it('is checked first on full autopilot when its planner has the plan check', () => {
    expect(
      planEvents(full, 'g', tasks, {
        checked: { priorItem: 'item-1' },
        summary,
        at,
        newId: counter()
      })
    ).toEqual([
      { type: 'plan-checking', at, goalId: 'g', tasks, priorItem: 'item-1', plainSummary: summary }
    ])
  })

  it('stops each task that does what the author wants to be asked about, and only that task', () => {
    const [store, show] = plannedTasks(
      [draft('store', [], 5), draft('show', ['store'])],
      defaultWhoBuilds([]),
      counter()
    ).map((task, index) =>
      index === 0 ? { ...task, approach: 'Add db/migrations/0002_notes.sql' } : task
    )
    const events = planEvents(full, 'g', [store, show], {
      checked: false,
      summary,
      at,
      newId: () => 'stop-1'
    })
    expect(events).toEqual([
      { type: 'tasks-planned', at, goalId: 'g', tasks: [store, show], plainSummary: summary },
      {
        type: 'stop-raised',
        at,
        stop: {
          id: 'stop-1',
          taskId: store.id,
          about: 'plan',
          reason: 'database-changes',
          text: 'This plan changes the database (db/migrations/0002_notes.sql).'
        }
      }
    ])
    const state = events.reduce(
      reduceOrchestrator,
      reduceOrchestrator(full, {
        type: 'goal-added',
        at,
        goal: { id: 'g', text: 'Goal', source: { kind: 'words' }, urgent: false }
      })
    )
    expect(state.tasks.map(({ status }) => status)).toEqual(['needs-you', 'queued'])
    const off = { ...full, settings: { ...full.settings, alwaysAskBefore: [] } }
    expect(
      planEvents(off, 'g', [store], { checked: false, summary, at, newId: counter() })
    ).toHaveLength(1)
  })
})

describe('approving a plan', () => {
  it('drops the tasks the author dropped, and their dependents wait on what they waited on', () => {
    expect(
      approvedTasks([
        proposed('a'),
        proposed('b', ['a'], true),
        proposed('c', ['b']),
        proposed('d', ['b', 'a'])
      ]).map(({ id, dependsOn }) => [id, dependsOn])
    ).toEqual([
      ['a', []],
      ['c', ['a']],
      ['d', ['a']]
    ])
  })

  it('keeps the files a task names, and a task without them gets none', () => {
    const files = ['src/notes.ts']
    expect(
      approvedTasks([{ ...proposed('a'), files }, proposed('b')]).map((task) => task.files)
    ).toEqual([files, undefined])
  })

  it('plans the kept tasks with the builders the author chose', () => {
    const state = reduceOrchestrator(proposedState(proposed('a'), proposed('b', ['a'])), {
      type: 'plan-task-builder-set',
      at,
      goalId: 'g',
      taskId: 'b',
      builder: OPUS_RUN
    })
    const event = approveEvent(state, 'g', at)
    expect(event).toMatchObject({
      type: 'tasks-planned',
      goalId: 'g',
      tasks: [
        { id: 'a', builder: CODEX_RUN },
        { id: 'b', builder: OPUS_RUN, dependsOn: ['a'] }
      ]
    })
    const planned = reduceOrchestrator(state, event)
    expect(planned.goals[0].plan).toEqual({ state: 'planned' })
    expect(planned.tasks.map(({ id, status }) => [id, status])).toEqual([
      ['a', 'queued'],
      ['b', 'queued']
    ])
  })

  it('refuses a plan with every task dropped, and a goal with no plan waiting', () => {
    const state = proposedState(proposed('a', [], true))
    expect(() => approveEvent(state, 'g', at)).toThrow(t('orchestrator.plan.allDropped'))
    const planned = reduceOrchestrator(
      proposedState(proposed('a')),
      approveEvent(proposedState(proposed('a')), 'g', at)
    )
    expect(() => approveEvent(planned, 'g', at)).toThrow(
      t('errors.orchestrator.noProposal', { id: 'g' })
    )
  })
})

describe('switching to full autopilot', () => {
  it('approves the plans that wait, but not one with every task dropped', () => {
    expect(
      releasedPlans(proposedState(proposed('a'), proposed('b', [], true)), at, counter())
    ).toMatchObject([{ type: 'tasks-planned', goalId: 'g', tasks: [{ id: 'a' }] }])
    expect(releasedPlans(proposedState(proposed('a', [], true)), at, counter())).toEqual([])
  })

  it('stops the tasks of a released plan as autopilot would, and keeps a held plan', () => {
    const risky = { ...proposed('a'), approach: 'Read `.env`' }
    expect(releasedPlans(proposedState(risky), at, () => 'stop-1')).toMatchObject([
      { type: 'tasks-planned' },
      { type: 'stop-raised', stop: { id: 'stop-1', taskId: 'a', reason: 'secrets' } }
    ])
    const held = reduceOrchestrator(
      reduceOrchestrator(
        reduceOrchestrator(proposedState(proposed('a')), {
          type: 'plan-changes-asked',
          at,
          goalId: 'g',
          changes: 'x'
        }),
        { type: 'plan-checking', at, goalId: 'g', tasks: [proposed('a')], priorItem: null }
      ),
      { type: 'plan-held', at, goalId: 'g', why: 'author' }
    )
    expect(releasedPlans(held, at, counter())).toEqual([])
  })
})
