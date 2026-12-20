import { describe, expect, it } from 'vitest'
import { defaultState } from '../../src/main/store'
import { byId } from '../../src/shared/by-id'
import { boardContent, menuCounts, nowBadge } from '../../src/renderer/src/board-menu'
import { boardModel } from '../../src/renderer/src/board-model'
import { reduceOrchestrator } from '../../src/shared/orchestrator/reducer'
import {
  newOrchestrator,
  type OrchestratorEvent,
  type OrchestratorState
} from '../../src/shared/orchestrator/state'
import type { AppState, QuickReplyState } from '../../src/shared/types'
import { orchestratorRows } from '../../src/renderer/src/orchestrator-rows'
import { needLine, panelSections } from '../../src/renderer/src/orchestrator-task-view'
import { plural, t } from '../../src/renderer/src/strings/t'
import { TASK_PLAN } from '../fixtures/orchestrator'
import { sessionOf, taskOf } from '../fixtures/session'

const at = (hours: number): string => new Date(2026, 10, 16, hours).toISOString()

// Project p is led by its orchestrator: tasks a to f each have a worktree with a builder, and goal
// g2 has a plan of three tasks, one dropped, waiting for Approve. Project q has a plain worktree.
function setup(): { state: AppState; orchestrator: OrchestratorState } {
  const state = defaultState()
  const space = state.spaces[0]
  for (const id of ['p', 'q'])
    state.projects.push({
      id,
      spaceId: space.id,
      name: `${id}-app`,
      slug: id,
      repoPath: `/${id}`,
      secrets: [],
      overrides: {}
    })
  const ids = ['a', 'b', 'c', 'd', 'e', 'f']
  for (const id of ids) {
    state.tasks.push(
      taskOf(`w-${id}`, { projectId: 'p', title: `Task ${id}`, builderSessionId: `b-${id}` })
    )
    state.sessions.push(
      sessionOf(`b-${id}`, { taskId: `w-${id}`, name: `Builder ${id}`, status: 'running' })
    )
  }
  state.tasks.push(taskOf('home', { projectId: 'p', orchestratorHome: true }))
  state.sessions.push(sessionOf('conversation', { taskId: 'home', unread: true }))
  state.tasks.push(taskOf('plain', { projectId: 'q' }))
  state.sessions.push(sessionOf('plain', { taskId: 'plain', status: 'running' }))
  const planned = (
    id: string
  ): { id: string; title: string; dependsOn: string[] } & typeof TASK_PLAN => ({
    id,
    title: `Task ${id}`,
    dependsOn: [],
    ...TASK_PLAN
  })
  const events: OrchestratorEvent[] = [
    {
      type: 'goal-added',
      at: at(8),
      goal: { id: 'g1', text: 'Export', source: { kind: 'words' }, urgent: false }
    },
    { type: 'tasks-planned', at: at(8), goalId: 'g1', tasks: ids.map(planned) },
    ...ids.map((id): OrchestratorEvent => ({
      type: 'task-started',
      at: at(9),
      taskId: id,
      molyTaskId: `w-${id}`
    })),
    { type: 'task-checking', at: at(10), taskId: 'b', phase: 'fixing' },
    { type: 'task-waits', at: at(10), taskId: 'c', until: at(14) },
    {
      type: 'question-asked',
      at: at(11),
      question: {
        id: 'q1',
        taskId: 'd',
        text: 'Include the tool calls?',
        options: ['No', 'Yes'],
        suggested: 'No'
      }
    },
    { type: 'task-stuck', kind: 'other', at: at(12), taskId: 'e' },
    { type: 'task-step-reached', at: at(10), taskId: 'f', step: 'ready' },
    {
      type: 'stop-raised',
      at: at(12),
      stop: {
        id: 's1',
        taskId: 'f',
        about: 'changes',
        reason: 'secrets',
        text: 'This task adds a key.'
      }
    },
    {
      type: 'goal-added',
      at: at(13),
      goal: { id: 'g2', text: 'Import', source: { kind: 'words' }, urgent: false }
    },
    { type: 'plan-proposed', at: at(13), goalId: 'g2', tasks: ['x', 'y', 'z'].map(planned) },
    { type: 'plan-task-dropped', at: at(13), goalId: 'g2', taskId: 'z', dropped: true }
  ]
  return { state, orchestrator: events.reduce(reduceOrchestrator, newOrchestrator('p', [])) }
}

const native: QuickReplyState = {
  kind: 'native',
  id: 'q1',
  question: 'Include the tool calls?',
  loading: false,
  multiple: false,
  secret: false,
  replies: [
    { text: 'No', recommended: true },
    { text: 'Yes', recommended: false }
  ]
}

function model(
  state: AppState,
  orchestrator: OrchestratorState,
  asking = true
): ReturnType<typeof boardModel> {
  return boardModel(state, {
    requests: [],
    quickReplies: asking ? { 'b-d': native } : {},
    lastLine: {},
    background: {},
    orchestrators: { p: orchestrator }
  })
}

describe('the Board with an orchestrator', () => {
  it('asks once for a timer-decided ready task on the Board and panel, until it lands', () => {
    const { state, orchestrator } = setup()
    const events: OrchestratorEvent[] = [
      { type: 'question-answered', at: at(12), questionId: 'q1', answer: 'No', by: 'timeout' },
      { type: 'task-step-reached', at: at(14), taskId: 'd', step: 'ready' }
    ]
    const ready = events.reduce(reduceOrchestrator, orchestrator)
    ready.questions.push({ ...ready.questions[0], id: 'q2' })
    const board = model(state, ready, false)
    expect(board.led.needs.filter(({ kind }) => kind === 'decided')).toEqual([
      expect.objectContaining({ key: 'decided/d', task: expect.objectContaining({ id: 'd' }) })
    ])
    expect(board.led.groups.flatMap(({ rows }) => rows).map(({ taskId }) => taskId)).not.toContain(
      'd'
    )
    expect(menuCounts(board, null).waiting).toBe(4)
    expect(orchestratorRows(ready, new Map(), new Date(at(14))).badge).toEqual({
      kind: 'needs-you',
      count: 4
    })
    const sections = panelSections(ready, new Date(at(14)))
    const asks = sections.needsYou.goals
      .flatMap(({ items }) => items)
      .filter(({ task }) => task.id === 'd')
    expect(asks).toHaveLength(1)
    expect(asks[0].ask).toEqual({ kind: 'accept', reason: 'decided' })
    if (asks[0].ask.kind !== 'stuck')
      expect(needLine(asks[0].ask)).toBe(
        'Moly chose for you on a question you did not answer. Check it, then Accept.'
      )
    expect(sections.working.goals.flatMap(({ items }) => items).map(({ id }) => id)).not.toContain(
      'd'
    )

    const merged = reduceOrchestrator(ready, {
      type: 'task-step-reached',
      at: at(15),
      taskId: 'd',
      step: 'merged'
    })
    expect(model(state, merged).led.needs.some(({ kind }) => kind === 'decided')).toBe(false)
    expect(
      panelSections(merged, new Date(at(15)))
        .needsYou.goals.flatMap(({ items }) => items)
        .some(({ task }) => task.id === 'd')
    ).toBe(false)
    expect(menuCounts(model(state, merged, false), null).waiting).toBe(3)
  })

  it('shows nothing of a goal on hold, its stuck task, question, stop and plan included', () => {
    const { state, orchestrator } = setup()
    const held = (['g1', 'g2'] as const).reduce(
      (board, goalId) => reduceOrchestrator(board, { type: 'goal-held', at: at(14), goalId }),
      orchestrator
    )
    const board = model(state, held, false)
    expect(board.led.needs).toEqual([])
    expect(board.led.groups).toEqual([])
    expect(orchestratorRows(held, new Map(), new Date(at(14))).badge).toBeNull()
  })

  it('asks to close or send back a ready task with no code changes, never to Accept it', () => {
    const { state, orchestrator } = setup()
    const events: OrchestratorEvent[] = [
      { type: 'question-answered', at: at(12), questionId: 'q1', answer: 'No', by: 'timeout' },
      { type: 'task-step-reached', at: at(14), taskId: 'd', step: 'ready' },
      { type: 'task-no-change-found', at: at(15), taskId: 'd', reason: 'It was already there' }
    ]
    const found = events.reduce(reduceOrchestrator, orchestrator)
    const board = model(state, found, false)
    expect(board.led.needs.filter((need) => 'task' in need && need.task.id === 'd')).toEqual([
      expect.objectContaining({
        kind: 'no-change',
        key: 'no-change/d',
        since: at(15),
        reason: 'It was already there'
      })
    ])
    expect(menuCounts(board, null).waiting).toBe(4)

    const sentBack = reduceOrchestrator(found, {
      type: 'task-checking',
      at: at(16),
      taskId: 'd',
      phase: 'fixing'
    })
    expect(model(state, sentBack, false).led.needs.some(({ kind }) => kind === 'no-change')).toBe(
      false
    )
  })

  it('uses the current timer decision, and leaves normal ready work without a card', () => {
    const { state, orchestrator } = setup()
    const ready = reduceOrchestrator(orchestrator, {
      type: 'task-step-reached',
      at: at(14),
      taskId: 'a',
      step: 'ready'
    })
    ready.settings = { ...ready.settings, autopilot: 'full', mergeOnItsOwn: true }
    const timed = {
      ...ready,
      questions: [
        {
          ...orchestrator.questions[0],
          taskId: 'a',
          answer: { text: 'No', by: 'timeout' as const, at: at(12) }
        }
      ]
    }
    expect(model(state, timed).led.needs.some(({ kind }) => kind === 'decided')).toBe(false)
    expect(
      panelSections(timed, new Date(at(14)))
        .working.goals.flatMap(({ items }) => items)
        .some(({ id }) => id === 'a')
    ).toBe(true)
    timed.settings.mergeOnItsOwn = false
    expect(model(state, timed).led.needs.some(({ kind }) => kind === 'decided')).toBe(true)
    timed.settings.mergeOnItsOwn = true
    ready.questions = [
      {
        ...orchestrator.questions[0],
        taskId: 'a',
        answer: { text: 'No', by: 'author', at: at(12) }
      }
    ]
    expect(model(state, ready).led.needs.some(({ kind }) => kind === 'decided')).toBe(false)
    expect(
      panelSections(ready, new Date(at(14)))
        .needsYou.goals.flatMap(({ items }) => items)
        .some(({ task }) => task.id === 'a')
    ).toBe(false)
  })

  it('shows a task put aside in Needs you with its reason, and drops it once taken back', () => {
    const { state, orchestrator } = setup()
    const aside = reduceOrchestrator(orchestrator, {
      type: 'task-put-aside',
      at: at(14),
      taskId: 'a',
      reason: 'restart-checks'
    })
    const needs = model(state, aside).led.needs
    expect(needs.at(-1)).toMatchObject({
      kind: 'put-aside',
      key: 'put-aside/a',
      reason: 'restart-checks',
      since: at(14)
    })
    const back = reduceOrchestrator(aside, { type: 'task-resumed', at: at(15), taskId: 'a' })
    expect(model(state, back).led.needs.map(({ kind }) => kind)).not.toContain('put-aside')
  })

  it('puts questions, stops, plans and stuck tasks in Needs you, and the builder asks only on its card', () => {
    const { state, orchestrator } = setup()
    Object.assign(byId(state.sessions, 'b-d', 'session'), {
      modelName: 'Opus 5.5',
      effortName: 'High'
    })
    const board = model(state, orchestrator)
    expect(board.led.needs.map(({ kind, key }) => [kind, key])).toEqual([
      ['question', 'question/q1'],
      ['stop', 'stop/s1'],
      ['plan', 'plan/g2'],
      ['stuck', 'stuck/e']
    ])
    expect(board.led.needs[0]).toMatchObject({
      project: 'p-app',
      builder: { sessionId: 'b-d', agent: 'claude', label: 'Opus 5.5 · High' }
    })
    expect(board.led.needs[2]).toMatchObject({ kind: 'plan', tasks: 2 })
    expect(board.needsYou.map(({ sessionId }) => sessionId)).not.toContain('b-d')
    byId(state.sessions, 'b-d', 'session').operatorWait = {
      reason: 'AskUserQuestion',
      count: 1,
      signalled: true
    }
    expect(model(state, orchestrator).needsYou).toEqual([])
  })

  it('titles a stop card by how many tasks of its project wait on a stop', () => {
    const { state, orchestrator } = setup()
    const titles = (led: OrchestratorState): string[] =>
      model(state, led).led.needs.flatMap((need) =>
        need.kind === 'stop' ? [plural('orchestrator.stopped.title', need.waiting)] : []
      )
    expect(titles(orchestrator)).toEqual(['Waiting for you · 1 task'])
    const stop = (id: string, taskId: string): OrchestratorEvent => ({
      type: 'stop-raised',
      at: at(14),
      stop: { id, taskId, about: 'changes', reason: 'secrets', text: 'This task adds a key.' }
    })
    const more: OrchestratorEvent[] = [
      stop('s2', 'a'),
      stop('s3', 'b'),
      stop('s4', 'f'),
      stop('s5', 'c'),
      { type: 'stop-resolved', at: at(15), stopId: 's5', approved: false }
    ]
    expect(titles(more.reduce(reduceOrchestrator, orchestrator))).toEqual(
      Array(4).fill('Waiting for you · 3 tasks')
    )
  })

  it("keeps another session in a builder's worktree in Running and gives it a Stopped card", () => {
    const { state, orchestrator } = setup()
    state.sessions.push(sessionOf('side', { taskId: 'w-a', status: 'running' }))
    const content = boardContent(model(state, orchestrator), null)
    expect(
      content.running.map(({ lane, cards }) => [lane.taskId, cards.map((card) => card.sessionId)])
    ).toEqual([
      ['w-a', ['side']],
      ['plain', ['plain']]
    ])
    byId(state.sessions, 'side', 'session').status = 'error'
    expect(
      model(state, orchestrator).needsYou.map(({ kind, sessionId }) => [kind, sessionId])
    ).toEqual([['stopped', 'side']])
  })

  it('adds no Finished or stopped rows for its worktrees, and keeps them for plain ones', () => {
    const { state, orchestrator } = setup()
    for (const session of state.sessions) {
      session.status = 'idle'
      session.unread = true
    }
    byId(state.sessions, 'b-a', 'session').status = 'error'
    expect(
      model(state, orchestrator).needsYou.map(({ kind, sessionId }) => [kind, sessionId])
    ).toEqual([['finished', 'plain']])
    byId(state.sessions, 'conversation', 'session').status = 'error'
    expect(
      model(state, orchestrator).needsYou.map(({ kind, sessionId }) => [kind, sessionId])
    ).toEqual([
      ['stopped', 'conversation'],
      ['finished', 'plain']
    ])
  })

  it('shows one Running group per orchestrator with a row per task at work or waiting', () => {
    const { state, orchestrator } = setup()
    byId(state.sessions, 'b-c', 'session').limitHit = {
      limitId: 'claude',
      at: '2030-01-01T00:00:00.000Z',
      window: 'fiveHour',
      resetsAt: at(14),
      estimated: false,
      error: 'limit'
    }
    const content = boardContent(model(state, orchestrator), null)
    expect(content.running.map(({ lane }) => lane.taskId)).toEqual(['plain'])
    expect(content.led.groups).toHaveLength(1)
    expect(content.led.groups[0].title).toBe(t('orchestrator.board.group', { project: 'p-app' }))
    expect(content.led.groups[0].rows).toEqual([
      expect.objectContaining({ taskId: 'a', glyph: 'running', line: 'Building' }),
      expect.objectContaining({
        taskId: 'b',
        glyph: 'running',
        line: t('orchestrator.checkingLine.fixing', { round: 1 })
      }),
      expect.objectContaining({
        taskId: 'c',
        glyph: 'paused',
        line: 'Waits, continues at 14:00',
        reason: 'Claude reached its usage limit'
      }),
      expect.objectContaining({ taskId: 'd', glyph: 'waiting', line: 'Needs you' })
    ])
  })

  it('shows Waiting for the connection for a waiting task and for a builder that waits itself', () => {
    const { state, orchestrator } = setup()
    byId(state.sessions, 'b-a', 'session').waitingForConnection = true
    const waiting = {
      ...orchestrator,
      tasks: orchestrator.tasks.map((task) =>
        task.id === 'c' ? { ...task, status: 'waits-connection' as const, waitsUntil: null } : task
      )
    }
    const rows = boardContent(model(state, waiting), null).led.groups[0].rows
    const line = t('orchestrator.connectionLine')
    expect(rows.find(({ taskId }) => taskId === 'a')).toMatchObject({ glyph: 'paused', line })
    expect(rows.find(({ taskId }) => taskId === 'c')).toMatchObject({ glyph: 'paused', line })
  })

  it('counts its tasks at work and what waits for the author in the Now badge, per space too', () => {
    const { state, orchestrator } = setup()
    const board = model(state, orchestrator)
    const space = state.spaces[0].id
    expect(boardContent(board, null).runningCount).toBe(3)
    expect(boardContent(board, 'elsewhere').led).toEqual({ needs: [], groups: [] })
    const counts = menuCounts(board, null)
    expect(counts).toMatchObject({ waiting: 4, running: 3, waitingBySpace: { [space]: 4 } })
    expect(nowBadge(counts)).toEqual({ kind: 'waiting', count: 4 })
    const calm: OrchestratorState = {
      ...orchestrator,
      questions: [],
      stops: [],
      goals: orchestrator.goals.slice(0, 1),
      tasks: orchestrator.tasks
        .filter(({ id }) => id !== 'e')
        .map((task) => (task.id === 'd' ? { ...task, status: 'running' as const } : task))
    }
    const quiet = boardModel(state, {
      requests: [],
      quickReplies: {},
      lastLine: {},
      background: {},
      orchestrators: { p: calm }
    })
    expect(nowBadge(menuCounts(quiet, null))).toEqual({ kind: 'running', count: 4 })
  })
})
