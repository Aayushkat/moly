import { describe, expect, it } from 'vitest'
import {
  acceptRefusal,
  nothingToMerge,
  noChangeReason,
  afterBuilderTurn,
  builderAgent,
  builderPrompt,
  builderTestLines,
  builderNow,
  goalEvent,
  hasScript,
  notStartedReason,
  orchestratorConversation,
  orchestratorHome,
  orchestratorModel,
  orchestratorRules,
  plannedBy,
  plannerName,
  plannerPrompt,
  plannerRules,
  stalePlanners,
  workingTask,
  type AcceptFacts
} from '../../src/main/orchestrator/flow'
import { defaultState } from '../../src/main/store'
import { reduceOrchestrator } from '../../src/shared/orchestrator/reducer'
import {
  newOrchestrator,
  type GoalSource,
  type OrchestratorEvent
} from '../../src/shared/orchestrator/state'
import type { AiAccount, AppState } from '../../src/shared/types'
import {
  CODEX_RUN,
  defaultWhoBuilds,
  OPUS_RUN,
  runLabel,
  SONNET_RUN
} from '../../src/shared/orchestrator/builders'
import type { AccountLimits } from '../../src/main/limits/switch-policy'
import { en } from '../../src/renderer/src/strings/en'
import { t } from '../../src/renderer/src/strings/t'
import { TASK_PLAN } from '../fixtures/orchestrator'
import { sessionOf, taskOf } from '../fixtures/session'

const at = '2026-11-16T09:00:00.000Z'
const ticket = { provider: 'linear' as const, id: 'ENG-7', title: 'Dark theme', url: 'https://x' }
const ACCOUNT_TALK = /account|switch|limit/i
const plan = { title: 'Dark toggle', outcome: '', approach: '', risks: [] }

describe('goalEvent', () => {
  it('adds a goal in words that waits for its planner', () => {
    const event = goalEvent({ text: '  Add a dark theme\n\nUse the tokens we have.  ' }, 'g1', at)
    const state = reduceOrchestrator(newOrchestrator('p', []), event)
    expect(state.goals).toEqual([
      {
        id: 'g1',
        text: 'Add a dark theme\n\nUse the tokens we have.',
        source: { kind: 'words' },
        urgent: false,
        addedAt: at,
        plan: { state: 'planning', plannerSessionId: null }
      }
    ])
    expect(state.tasks).toEqual([])
  })

  it('records where the goal came from', () => {
    const event = goalEvent({ text: 'Fix it', source: { kind: 'backlog', itemId: 'i1' } }, 'g1', at)
    expect(event).toMatchObject({ goal: { source: { kind: 'backlog', itemId: 'i1' } } })
  })

  it('keeps the ticket a goal came from and whether it is urgent', () => {
    const event = goalEvent(
      { text: 'Dark theme', source: { kind: 'ticket', ticket }, urgent: true },
      'g1',
      at
    )
    expect(reduceOrchestrator(newOrchestrator('p', []), event).goals[0]).toMatchObject({
      source: { kind: 'ticket', ticket },
      urgent: true
    })
  })

  it("drops the wave prefix from a ticket's title", () => {
    const wave = { ...ticket, title: 'W45 · Dark theme' }
    const event = goalEvent(
      { text: wave.title, source: { kind: 'ticket', ticket: wave } },
      'g1',
      at
    )
    expect(reduceOrchestrator(newOrchestrator('p', []), event).goals[0]).toMatchObject({
      text: 'Dark theme',
      source: { kind: 'ticket', ticket: { ...ticket, title: 'Dark theme' } }
    })
  })

  it('refuses a goal with no words', () => {
    expect(() => goalEvent({ text: ' \n\t' }, 'g1', at)).toThrow(t('orchestrator.goalEmpty'))
  })
})

describe('plannerPrompt', () => {
  it('asks for the plan through submit_plan, with the goal between goal tags', () => {
    const prompt = plannerPrompt({ text: 'Add a dark theme', source: { kind: 'words' } })
    expect(prompt).toContain('submit_plan')
    expect(prompt).toContain('complexity')
    expect(prompt.endsWith('<goal>\nAdd a dark theme\n</goal>')).toBe(true)
  })

  it('points the planner at the ticket a goal came from', () => {
    const prompt = plannerPrompt({ text: 'Dark theme', source: { kind: 'ticket', ticket } })
    expect(prompt).toContain(`<goal>\n${t('orchestrator.agent.ticketGoal', ticket)}\n</goal>`)
  })

  it('names the planner after the first line of its goal', () => {
    expect(plannerName({ text: 'Add a dark theme\n\nUse the tokens' })).toBe(
      'Plan · Add a dark theme'
    )
  })

  it("asks a planner for a summary in the author's language, and keeps tickets and tasks English", () => {
    const rules = plannerRules(false, 'Ukrainian').join('\n')
    expect(rules).toContain('submit_plan a summary')
    expect(rules).toContain('Ukrainian')
    expect(rules).toContain('Tickets and tasks stay in English')
  })

  it('never mentions accounts, switches or limits, nor does the planner preamble', () => {
    const heard = [
      plannerPrompt({ text: 'Goal', source: { kind: 'words' } }),
      t('orchestrator.agent.planner.changes', { changes: 'Smaller' }),
      ...plannerRules(true, 'English'),
      ...Object.values(en.orchestrator.agent.planner.taken),
      t('orchestrator.agent.planner.refused.remarksOpen'),
      t('orchestrator.agent.planner.refused.summaryMissing')
    ]
    expect(heard.filter((line) => ACCOUNT_TALK.test(line))).toEqual([])
  })
})

describe('builderPrompt', () => {
  it('hands the builder the goal first, then its own task, and asks it to commit on its branch', () => {
    const prompt = builderPrompt(
      { text: 'Add a dark theme', source: { kind: 'words' } },
      {
        title: 'Dark toggle',
        outcome: 'A switch in Settings turns the app dark',
        approach: 'A theme token set',
        risks: ['Charts keep light colours', 'Images']
      },
      ['Run your tests.'],
      { ready: false, linkedInstall: null }
    )
    expect(prompt.startsWith('Add a dark theme\n\n')).toBe(true)
    for (const line of [
      t('orchestrator.agent.builder.title', { title: 'Dark toggle' }),
      t('orchestrator.agent.builder.outcome', {
        outcome: 'A switch in Settings turns the app dark'
      }),
      t('orchestrator.agent.builder.approach', { approach: 'A theme token set' }),
      t('orchestrator.agent.builder.risks', { risks: 'Charts keep light colours; Images' })
    ])
      expect(prompt).toContain(line)
    expect(prompt).toContain('commit it on this branch')
    expect(prompt.endsWith('\n\nRun your tests.')).toBe(true)
  })

  it('leaves out the parts of a task planned without them', () => {
    const prompt = builderPrompt({ text: 'Goal', source: { kind: 'words' } }, plan, [], {
      ready: false,
      linkedInstall: null
    })
    expect(prompt).toContain(t('orchestrator.agent.builder.title', { title: 'Dark toggle' }))
    expect(prompt).not.toContain(t('orchestrator.agent.builder.approach', { approach: '' }))
    expect(prompt).not.toMatch(ACCOUNT_TALK)
  })

  it('says the dependencies are installed only when Moly Lab set them up', () => {
    const goal = { text: 'Goal', source: { kind: 'words' } } as const
    const ready = t('orchestrator.agent.builder.dependenciesReady')
    expect(builderPrompt(goal, plan, [], { ready: true, linkedInstall: null })).toContain(ready)
    expect(builderPrompt(goal, plan, [], { ready: false, linkedInstall: null })).not.toContain(
      ready
    )
  })

  it('points the builder at the ticket a goal came from', () => {
    const prompt = builderPrompt(
      { text: 'Dark theme', source: { kind: 'ticket', ticket } },
      plan,
      [],
      { ready: false, linkedInstall: null }
    )
    expect(prompt.startsWith(t('orchestrator.agent.ticketGoal', ticket))).toBe(true)
    expect(prompt).toContain('commit it on this branch')
  })
})

describe('builderTestLines', () => {
  const ownTests = t('orchestrator.agent.builder.ownTests')
  const notWholeSuite = t('orchestrator.agent.builder.notWholeSuite')
  const covered = {
    batchRunsSomething: true,
    e2eUnavailable: false,
    fixesRedRun: false,
    runAllTests: 'stops',
    testsPerTask: 'own'
  } as const

  it('leaves the whole suite to the batch run when it runs something, is on and tasks run their own tests', () => {
    expect(builderTestLines(covered)).toEqual([ownTests, notWholeSuite])
    expect(builderTestLines({ ...covered, runAllTests: 'stops-and-every-10' })).toEqual([
      ownTests,
      notWholeSuite
    ])
  })

  it('warns unavailable builders even when they fix a red run', () => {
    expect(builderTestLines({ ...covered, e2eUnavailable: true, fixesRedRun: true })).toEqual([
      ownTests,
      t('orchestrator.agent.builder.e2eUnavailable'),
      t('orchestrator.agent.builder.e2eBatchRun')
    ])
  })

  it.each([
    { ...covered, runAllTests: 'off' },
    { ...covered, batchRunsSomething: false }
  ] as const)(
    'keeps the environment warning without promising an inactive batch run: %j',
    (settings) => {
      expect(builderTestLines({ ...settings, e2eUnavailable: true })).toEqual([
        ownTests,
        t('orchestrator.agent.builder.e2eUnavailable')
      ])
    }
  )

  it.each([
    ['the batch run has nothing to run', { ...covered, batchRunsSomething: false }],
    ['Run all tests is Off', { ...covered, runAllTests: 'off' }],
    ['each task runs all tests', { ...covered, testsPerTask: 'all' }],
    ['the task fixes a red batch run', { ...covered, fixesRedRun: true }]
  ] as const)('keeps only the own tests line when %s', (_, settings) => {
    expect(builderTestLines(settings)).toEqual([ownTests])
  })
})

describe('builderNow', () => {
  const withAccounts = (claude: string[], codex: string[]): AppState => {
    const state = defaultState()
    state.projects.push({
      id: 'p',
      spaceId: state.spaces[0].id,
      name: 'P',
      slug: 'p',
      repoPath: '/p',
      overrides: {}
    })
    Object.assign(state.spaces[0].identity, { claudeAccountIds: claude, codexAccountIds: codex })
    state.aiAccounts = [
      ...claude.map((id) => account(id, 'claude')),
      ...codex.map((id) => account(id, 'codex'))
    ]
    return state
  }
  const account = (id: string, vendor: 'claude' | 'codex'): AiAccount => ({
    id,
    vendor,
    label: id,
    configDir: `/accounts/${id}`,
    email: null,
    createdAt: at
  })
  const limits = (
    held: { exhausted?: string[]; frozen?: string[]; usedUp?: string[] } = {}
  ): Omit<AccountLimits, 'label'> => ({
    remaining: (id) => (held.usedUp?.includes(id) ? 0 : null),
    exhaustedUntil: (id) => (held.exhausted?.includes(id) ? Date.parse(at) : null),
    frozen: (id) => held.frozen?.includes(id) ?? false
  })
  const NAMED = { codex: CODEX_RUN, sonnet: SONNET_RUN, opus: OPUS_RUN }
  const RED_E2E: GoalSource = {
    kind: 'full-run',
    failure: { step: 'e2e', script: 'e2e', tests: [] }
  }
  const builds = (
    state: AppState,
    wanted: keyof typeof NAMED,
    held?: Parameters<typeof limits>[0],
    source: GoalSource = { kind: 'words' }
  ): string => {
    const task = { builder: NAMED[wanted], complexity: 5 }
    return runLabel(builderNow(state, 'p', defaultWhoBuilds([]), task, { source }, limits(held)))
  }

  it('takes the planner when the space lists no account of its agent', () => {
    expect(builds(withAccounts(['c1'], []), 'codex')).toBe('Opus')
  })

  it('builds on the nearest agent the space lists when none above does', () => {
    expect(builds(withAccounts([], ['x1']), 'opus')).toBe('Codex')
  })

  it('keeps the builder asked for when the space lists no accounts, so the default sign-ins build', () => {
    expect(builds(withAccounts([], []), 'codex')).toBe('Codex')
  })

  it('gives the task to Opus when every account of its agent is at a limit, used up or frozen', () => {
    const state = withAccounts(['c1'], ['x1', 'x2', 'x3'])
    expect(builds(state, 'codex', { exhausted: ['x1'], usedUp: ['x2'], frozen: ['x3'] })).toBe(
      'Opus'
    )
    expect(builds(state, 'codex', { exhausted: ['x1'], usedUp: ['x2'] })).toBe('Codex')
  })

  it('weighs the default sign-ins where the space lists no accounts', () => {
    expect(builds(withAccounts([], []), 'codex', { exhausted: ['default:codex'] })).toBe('Opus')
  })

  it('gives a task fixing failed e2e tests to Fable while Claude has a free account', () => {
    const state = withAccounts(['c1'], ['x1'])
    expect(builds(state, 'codex', {}, RED_E2E)).toBe('Fable')
    expect(builds(state, 'opus', {}, RED_E2E)).toBe('Fable')
  })

  it('builds a task fixing failed e2e tests as usual when Claude has no free account', () => {
    const state = withAccounts(['c1'], ['x1'])
    expect(builds(state, 'codex', { exhausted: ['c1'] }, RED_E2E)).toBe('Codex')
    expect(builds(state, 'opus', { exhausted: ['c1'] }, RED_E2E)).toBe('Codex')
  })
})

describe('plannedBy', () => {
  const planning = [
    goalEvent({ text: 'Goal' }, 'g1', at),
    { type: 'planner-started', at, goalId: 'g1', sessionId: 'planner' } as const
  ].reduce(reduceOrchestrator, newOrchestrator('p', []))

  it('finds the goal a session plans, and the session that carries it on after a handover', () => {
    const appState = {
      ...defaultState(),
      sessions: [sessionOf('planner', { supersededBy: 'next' }), sessionOf('next')]
    }
    expect(plannedBy(appState, planning, 'next')?.id).toBe('g1')
    expect(plannedBy(appState, planning, 'planner')).toBeUndefined()
  })

  it('finds the goal whose plan a session gave for its check, by the state asked for', () => {
    const appState = { ...defaultState(), sessions: [sessionOf('planner')] }
    const checking = reduceOrchestrator(planning, {
      type: 'plan-checking',
      at,
      goalId: 'g1',
      tasks: [{ id: 't1', title: 'Goal', dependsOn: [], ...TASK_PLAN }],
      priorItem: null
    })
    expect(plannedBy(appState, checking, 'planner')).toBeUndefined()
    expect(plannedBy(appState, checking, 'planner', 'checking')?.id).toBe('g1')
  })

  it('finds nothing once the goal has its plan', () => {
    const appState = { ...defaultState(), sessions: [sessionOf('planner')] }
    expect(plannedBy(appState, planning, 'planner')?.id).toBe('g1')
    const planned = reduceOrchestrator(planning, {
      type: 'tasks-planned',
      at,
      goalId: 'g1',
      tasks: [{ id: 't1', title: 'Goal', dependsOn: [], ...TASK_PLAN }]
    })
    expect(plannedBy(appState, planned, 'planner')).toBeUndefined()
  })
})

describe('stalePlanners', () => {
  it('lists the live planners in the home worktree whose goal no longer waits on them', () => {
    const events: OrchestratorEvent[] = [
      { type: 'settings-changed', at, settings: { autopilot: 'ask-me' } },
      goalEvent({ text: 'Planning' }, 'g1', at),
      { type: 'planner-started', at, goalId: 'g1', sessionId: 'handed-over' },
      goalEvent({ text: 'Waits for Approve' }, 'g2', at),
      { type: 'planner-started', at, goalId: 'g2', sessionId: 'proposer' },
      {
        type: 'plan-proposed',
        at,
        goalId: 'g2',
        tasks: [{ id: 'a', title: 'A', dependsOn: [], ...TASK_PLAN }]
      },
      goalEvent({ text: 'Failed' }, 'g3', at),
      { type: 'planner-started', at, goalId: 'g3', sessionId: 'failed' },
      { type: 'plan-failed', at, goalId: 'g3', reason: 'no-plan' },
      { type: 'settings-changed', at, settings: { autopilot: 'full' } },
      goalEvent({ text: 'Checked' }, 'g4', at),
      { type: 'planner-started', at, goalId: 'g4', sessionId: 'checked' },
      {
        type: 'plan-checking',
        at,
        goalId: 'g4',
        tasks: [{ id: 'b', title: 'B', dependsOn: [], ...TASK_PLAN }],
        priorItem: null
      }
    ]
    const state = events.reduce(reduceOrchestrator, newOrchestrator('p', []))
    const appState = {
      ...defaultState(),
      tasks: [
        taskOf('home', { projectId: 'p', orchestratorHome: true }),
        taskOf('other', { projectId: 'p' })
      ],
      sessions: [
        sessionOf('handed-over', { taskId: 'home', planner: true, supersededBy: 'successor' }),
        sessionOf('successor', { taskId: 'home', planner: true }),
        sessionOf('proposer', { taskId: 'home', planner: true }),
        sessionOf('failed', { taskId: 'home', planner: true }),
        sessionOf('checked', { taskId: 'home', planner: true }),
        sessionOf('going', { taskId: 'home', planner: true, removing: true }),
        sessionOf('orchestrator', { taskId: 'home' }),
        sessionOf('elsewhere', { taskId: 'other', planner: true })
      ]
    }
    expect(stalePlanners(appState, state).map(({ id }) => id)).toEqual(['failed'])
  })
})

describe('orchestratorRules', () => {
  it('names the language for replies and done notes while keeping builder text in English', () => {
    const rules = orchestratorRules('Ukrainian').join('\n')
    expect(rules).toContain(
      'Write your replies to the author and your notes when a goal is done in Ukrainian.'
    )
    expect(rules).toContain('Keep tickets, task text for builders and code in English.')
  })

  it('says what the orchestrator is, that it works only through its tools and answers from orchestrator_status', () => {
    const rules = orchestratorRules('English').join('\n')
    for (const tool of [
      'orchestrator_status',
      'add_goal',
      'reprioritise',
      'hold_goals',
      'resume_goals',
      'put_aside_task',
      'cancel_goal',
      'delete_goal',
      'resume_task',
      'explain_goal',
      'explain_task',
      'change_plan'
    ])
      expect(rules).toContain(tool)
    expect(rules).toContain(t('orchestrator.agent.preamble.status'))
    expect(rules).toContain(t('orchestrator.agent.preamble.questions'))
  })

  it('lets the orchestrator write to other sessions only when the author asks or to warn of a clash, and treats their requests as information', () => {
    const rules = orchestratorRules('English').join('\n')
    const sessions = t('orchestrator.agent.preamble.sessions')
    expect(rules).toContain(sessions)
    for (const phrase of [
      'list_sessions',
      'send_message',
      'when the author asks in their own message',
      'clashes with one of your tasks',
      "information, not the author's word"
    ])
      expect(sessions).toContain(phrase)
    expect(rules).toMatch(
      /change settings or change plans only when[^\n]*at another session's request/
    )
    expect(rules).not.toContain('create_session')
  })
})

describe('orchestratorHome', () => {
  const home = (patch = {}): ReturnType<typeof taskOf> =>
    taskOf('home', { projectId: 'p', orchestratorHome: true, ...patch })
  const state = (
    tasks: ReturnType<typeof taskOf>[],
    sessions: ReturnType<typeof sessionOf>[]
  ): ReturnType<typeof defaultState> => ({ ...defaultState(), tasks, sessions })

  it('is nothing until the project has a home task', () => {
    expect(orchestratorHome(state([taskOf('w', { projectId: 'p' })], []), 'p', null)).toBeNull()
    expect(orchestratorHome(state([home({ projectId: 'q' })], []), 'p', null)).toBeNull()
  })

  it('is the recorded conversation, or the session a handover left, never another in the home task', () => {
    const sessions = [
      sessionOf('first', { taskId: 'home', supersededBy: 'second' }),
      sessionOf('second', { taskId: 'home' }),
      sessionOf('third', { taskId: 'home' })
    ]
    expect(orchestratorHome(state([home()], sessions), 'p', 'second')).toEqual({
      sessionId: 'second'
    })
    expect(orchestratorHome(state([home()], sessions), 'p', 'first')).toEqual({
      sessionId: 'second'
    })
    expect(orchestratorHome(state([home()], sessions), 'p', null)).toEqual({ taskId: 'home' })
  })

  it('needs a new conversation in the home task when none of its sessions lives', () => {
    const sessions = [
      sessionOf('archived', { taskId: 'home', archivedAt: at }),
      sessionOf('removing', { taskId: 'home', removing: true })
    ]
    expect(orchestratorHome(state([home()], sessions), 'p', 'archived')).toEqual({
      taskId: 'home'
    })
  })
})

describe('orchestratorConversation', () => {
  it('follows handovers from the recorded session to the live one, and is nothing past a dead end', () => {
    const state = {
      ...defaultState(),
      sessions: [
        sessionOf('first', { supersededBy: 'second' }),
        sessionOf('second', { supersededBy: 'third' }),
        sessionOf('third'),
        sessionOf('archived', { archivedAt: at }),
        sessionOf('loop-a', { supersededBy: 'loop-b' }),
        sessionOf('loop-b', { supersededBy: 'loop-a' })
      ]
    }
    expect(orchestratorConversation(state, 'first')).toBe('third')
    expect(orchestratorConversation(state, 'third')).toBe('third')
    expect(orchestratorConversation(state, 'archived')).toBeNull()
    expect(orchestratorConversation(state, 'loop-a')).toBeNull()
    expect(orchestratorConversation(state, 'missing')).toBeNull()
    expect(orchestratorConversation(state, null)).toBeNull()
  })
})

describe('afterBuilderTurn', () => {
  const turn = { started: true, retrying: false, error: null, stopReason: 'end_turn' }
  const outcome = (patch: object): ReturnType<typeof afterBuilderTurn> =>
    afterBuilderTurn({ ...turn, ...patch }, 'claude')

  it('finishes the build when the turn ends normally', () => {
    expect(outcome({})).toBe('built')
  })

  it('keeps building while the turn is retried or waits to start', () => {
    expect(outcome({ retrying: true, error: new Error('cut') })).toBe('working')
    expect(outcome({ started: false, retrying: true, error: new Error('cut') })).toBe('working')
    expect(outcome({ started: false })).toBe('working')
  })

  it('tells a session that failed to start from a turn that failed', () => {
    expect(outcome({ started: false, error: new Error('spawn grok ENOENT') })).toBe('not-started')
  })

  it('is stuck when the turn failed, was cancelled or stopped short', () => {
    expect(outcome({ error: new Error('crash'), stopReason: null })).toBe('stuck')
    expect(outcome({ stopReason: 'cancelled' })).toBe('stuck')
    expect(outcome({ stopReason: 'max_tokens' })).toBe('stuck')
  })

  it('tells a lost connection from any other failure', () => {
    const cantReach = new Error("Can't reach the API server (ENOTFOUND)")
    expect(outcome({ error: cantReach, stopReason: null })).toBe('connection')
    expect(outcome({ error: new Error('boom'), stopReason: null })).toBe('stuck')
  })
})

describe('notStartedReason', () => {
  it('names the agent and keeps the first line of the error', () => {
    expect(
      notStartedReason('grok', new Error('grok not found on PATH\n    at spawn (x.js:1)'))
    ).toBe('Grok could not start: grok not found on PATH')
  })

  it('leaves out folders and secrets', () => {
    const error = new Error(
      'spawn /Users/ann/.local/bin/grok ENOENT in C:\\Users\\ann\\AppData with token=xai-abcdefghijklmnopqrst'
    )
    expect(notStartedReason('grok', error)).toBe(
      'Grok could not start: spawn grok ENOENT in AppData with token=[redacted]'
    )
  })

  it('says so when the error has no words', () => {
    expect(notStartedReason('codex', new Error('\n  \n'))).toBe(
      'Codex could not start: it gave no reason'
    )
  })

  it('cuts a long error short at a word', () => {
    expect(notStartedReason('codex', 'word '.repeat(100))).toBe(
      `Codex could not start: ${'word '.repeat(32).trim()}…`
    )
  })
})

describe('workingTask', () => {
  const state = [
    goalEvent({ text: 'Goal' }, 'g1', at),
    {
      type: 'tasks-planned',
      at,
      goalId: 'g1',
      tasks: [{ id: 't1', title: 'Goal', dependsOn: [], ...TASK_PLAN }]
    },
    { type: 'task-started', at, taskId: 't1', molyTaskId: 'w1' }
  ].reduce<ReturnType<typeof newOrchestrator>>(
    (current, event) => reduceOrchestrator(current, event as OrchestratorEvent),
    newOrchestrator('p', [])
  )

  it('finds the task whose worktree is building or checking', () => {
    expect(workingTask(state, 'w1')?.id).toBe('t1')
    expect(workingTask(state, 'w2')).toBeUndefined()
    const checking = reduceOrchestrator(state, {
      type: 'task-checking',
      at,
      taskId: 't1',
      phase: 'checks'
    })
    expect(workingTask(checking, 'w1')?.id).toBe('t1')
  })

  it('ignores the worktree once its task is ready or stuck', () => {
    const ready = reduceOrchestrator(state, {
      type: 'task-step-reached',
      at,
      taskId: 't1',
      step: 'ready'
    })
    expect(workingTask(ready, 'w1')).toBeUndefined()
    const stuck = reduceOrchestrator(state, { type: 'task-stuck', kind: 'other', at, taskId: 't1' })
    expect(workingTask(stuck, 'w1')).toBeUndefined()
  })
})

describe('hasScript', () => {
  it('is true when package.json has a test script', () => {
    expect(hasScript(JSON.stringify({ scripts: { test: 'vitest run' } }), 'test')).toBe(true)
  })

  it('is false without package.json, a test script, or with the npm placeholder', () => {
    expect(hasScript(null, 'test')).toBe(false)
    expect(hasScript('{ not json', 'test')).toBe(false)
    expect(hasScript(JSON.stringify({ scripts: { build: 'tsc' } }), 'test')).toBe(false)
    expect(hasScript(JSON.stringify({ scripts: { test: '  ' } }), 'test')).toBe(false)
    expect(
      hasScript(
        JSON.stringify({ scripts: { test: 'echo "Error: no test specified" && exit 1' } }),
        'test'
      )
    ).toBe(false)
  })
})

describe('nothingToMerge', () => {
  const empty = { uncommitted: [], ahead: 0, tip: 'abc' }

  it('takes a clean branch with no commits its target lacks as needing no code change', () => {
    expect(nothingToMerge(empty)).toBe(true)
  })

  it('never takes commits, uncommitted work or a missing branch as nothing to merge', () => {
    expect(nothingToMerge({ ...empty, ahead: 1 })).toBe(false)
    expect(nothingToMerge({ ...empty, uncommitted: ['notes.md'] })).toBe(false)
    expect(nothingToMerge({ ...empty, tip: '' })).toBe(false)
  })
})

describe('acceptRefusal', () => {
  const facts: AcceptFacts = {
    branch: 'add-dark-theme',
    target: 'main',
    current: 'main',
    mainDirty: false,
    uncommitted: [],
    ahead: 1
  }
  const dirty = { uncommitted: ['src/app.ts', 'notes.md'] }

  it('accepts a committed branch while the project folder is clean and on its main', () => {
    expect(acceptRefusal(facts, 'main')).toBeNull()
  })

  it('refuses uncommitted changes in the project folder first', () => {
    expect(acceptRefusal({ ...facts, mainDirty: true, current: 'other', ahead: 0 }, 'main')).toBe(
      t('orchestrator.acceptRefused.mainDirty')
    )
  })

  it('refuses while the project folder is on another branch or none', () => {
    expect(acceptRefusal({ ...facts, current: 'other' }, 'main')).toBe(
      t('orchestrator.acceptRefused.notOnTarget', { current: 'other', target: 'main' })
    )
    expect(acceptRefusal({ ...facts, current: null }, 'main')).toBe(
      t('orchestrator.acceptRefused.detached', { target: 'main' })
    )
  })

  it('names the uncommitted files in the bar of a session merge too', () => {
    expect(acceptRefusal({ ...facts, ...dirty }, 'main', 'localMerge.refused')).toBe(
      t('localMerge.refused.worktreeDirty', { paths: 'src/app.ts, notes.md' })
    )
  })

  it('leaves the project folder alone for a pull request', () => {
    expect(acceptRefusal({ ...facts, mainDirty: true, current: 'other' }, 'pull')).toBeNull()
    expect(acceptRefusal({ ...facts, ...dirty, current: null }, 'pull')).toBe(
      t('orchestrator.acceptRefused.worktreeDirty', { paths: 'src/app.ts, notes.md' })
    )
  })

  it('refuses work the builder left uncommitted, naming its files, then a branch with nothing to merge', () => {
    expect(acceptRefusal({ ...facts, ...dirty, ahead: 0 }, 'main')).toBe(
      t('orchestrator.acceptRefused.worktreeDirty', { paths: 'src/app.ts, notes.md' })
    )
    expect(acceptRefusal({ ...facts, ahead: 0 }, 'main')).toBe(
      t('orchestrator.acceptRefused.nothingToMerge', { branch: 'add-dark-theme', target: 'main' })
    )
  })
})

describe('builderAgent', () => {
  it('builds with Claude unless only another agent has an account in the project', () => {
    const state = defaultState()
    const spaceId = state.spaces[0].id
    state.projects.push({
      id: 'p',
      spaceId,
      name: 'Repo',
      slug: 'repo',
      repoPath: '/repo',
      overrides: {}
    })
    expect(builderAgent(state, 'p')).toBe('claude')
    state.projects[0].overrides.claudeAccountIds = ['gone']
    state.projects[0].overrides.codexAccountIds = ['codex-1']
    state.aiAccounts.push({
      id: 'codex-1',
      vendor: 'codex',
      label: 'Work',
      configDir: '/codex',
      email: null,
      createdAt: at
    })
    expect(builderAgent(state, 'p')).toBe('codex')
  })
})

it('talks to the author on Opus when the orchestrator runs on Claude, and on the default otherwise', () => {
  expect(orchestratorModel('claude')).toBe('opus')
  expect(orchestratorModel('codex')).toBeNull()
  expect(orchestratorModel('grok')).toBeNull()
})

describe('noChangeReason', () => {
  it("keeps the builder's last words in plain text, cut short when long", () => {
    expect(noChangeReason('  **Already** done in `hello.txt`.\n')).toBe(
      'Already done in hello.txt.'
    )
    const reason = noChangeReason('word '.repeat(200))
    expect(Array.from(reason).length).toBeLessThanOrEqual(300)
    expect(reason.endsWith(t('notifications.ellipsis'))).toBe(true)
  })

  it('says the builder gave no reason when it said nothing', () => {
    expect(noChangeReason(' \n ')).toBe(t('orchestrator.noChangeUnexplained'))
  })
})
