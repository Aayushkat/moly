import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  HANDOFF_PROMPT,
  switchContinuation,
  transferPrompt
} from '../../src/main/accounts/switch-account'
import { titlePrompt } from '../../src/main/agents/session-title'
import {
  envelope,
  registerMessagingTools,
  turnEndReport,
  type Messenger
} from '../../src/main/comms/messenger'
import { MolylabMcp, readSession, type MolylabContext } from '../../src/main/comms/molylab-mcp'
import { installGuards } from '../../src/main/finish/git-hooks'
import { linkedTicketRule, taskPreamble } from '../../src/main/finish/merge-policy'
import { HiggsfieldError } from '../../src/main/higgsfield/errors'
import { enrichHiggsfieldResult } from '../../src/main/higgsfield/results'
import { registerLinearTools } from '../../src/main/linear/tools'
import { registerSpaceTools } from '../../src/main/comms/space-tools'
import type { PullsSnapshot } from '../../src/shared/pull-requests'
import type { SessionManager } from '../../src/main/agents/session-manager'
import { agentErrorText, LocalizedError } from '../../src/shared/localized-error'
import { putAsideRefusal } from '../../src/main/orchestrator/commands'
import {
  builderPrompt,
  builderTestLines,
  plannerPrompt,
  pullFixPrompt,
  sentFixPrompt
} from '../../src/main/orchestrator/flow'
import { OrchestratorTools, type OrchestratorToolsDeps } from '../../src/main/orchestrator/tools'
import { explainTask, findTask, orchestratorStatus } from '../../src/main/orchestrator/views'
import { QuickReplies, replyPrompt } from '../../src/main/agents/quick-replies'
import { planDirectEdit, type PlannedEdit } from '../../src/main/frontend/direct-edit'
import type { Run } from '../../src/shared/orchestrator/builders'
import { SkillAgentTools } from '../../src/main/skills/agent-tools'
import { defaultState, type StateStore } from '../../src/main/store'
import { ticketPrompt } from '../../src/main/tickets/tickets'
import { checkerRefusal, fixesPrompt } from '../../src/main/work/fresh-checks'
import { editFlow } from '../../src/main/work/flow-edit'
import { planNudge } from '../../src/main/work/nudge-policy'
import { emptyChecks, findItem, reportCheck } from '../../src/main/work/work-items'
import { WorkTools, type WorkToolsDeps } from '../../src/main/work/work-tools'
import { en } from '../../src/renderer/src/strings/en'
import { setLanguage, t } from '../../src/renderer/src/strings/t'
import { checkPlan } from '../../src/shared/orchestrator/plan'
import { planDocument } from '../../src/shared/orchestrator/plan-check'
import { fixGoalText } from '../../src/shared/orchestrator/full-run'
import { reduceOrchestrator } from '../../src/shared/orchestrator/reducer'
import {
  newOrchestrator,
  type OrchestratorEvent,
  type PlannedTask
} from '../../src/shared/orchestrator/state'
import type { ChatItem } from '../../src/shared/types'
import { guardPaths } from '../fixtures/guards'
import { TASK_PLAN } from '../fixtures/orchestrator'
import { RU_MARK } from '../fixtures/rewritten-ru'
import { sessionOf, taskOf } from '../fixtures/session'
import { workItem, workOf } from '../fixtures/work-item'

// Russian here rewrites every English string, so any agent-facing text that follows the author's
// language shows up as a difference from English.
vi.mock('../../src/renderer/src/strings/ru', async () => ({
  ru: (await import('../fixtures/rewritten-ru')).rewrittenRu()
}))

const continuation = {
  taskTitle: 'Fix parser',
  branch: 'moly/fix-parser',
  baseRef: 'main',
  summary: 'Parser updated; run tests.'
}
function fixture(): {
  state: ReturnType<typeof defaultState>
  ctx: MolylabContext
  items: ChatItem[]
} {
  const state = defaultState()
  const ctx = { callerSessionId: 'a', spaceId: state.spaces[0].id, linear: false, jira: false }
  state.projects = [
    {
      id: 'p',
      spaceId: ctx.spaceId,
      name: 'Repo',
      slug: 'repo',
      repoPath: '/repo',
      secrets: [],
      overrides: {}
    }
  ]
  state.tasks = [taskOf('task', { projectId: 'p' })]
  state.sessions = [
    sessionOf('a', { taskId: 'task' }),
    sessionOf('b', {
      taskId: 'task',
      agent: 'codex',
      pausedUntil: '2099-01-01T00:00:00Z'
    })
  ]
  const items: ChatItem[] = [
    { kind: 'user', id: 'u', turnId: 't', content: [{ type: 'text', text: 'Fix parser' }] },
    { kind: 'thought', id: 'h', turnId: 't', content: [{ type: 'text', text: 'Inspect parser' }] },
    {
      kind: 'tool',
      id: 'x',
      turnId: 't',
      title: 'Read',
      toolName: 'read',
      status: 'completed',
      startedAt: '',
      content: [],
      output: 'Parser source'
    },
    { kind: 'agent', id: 'r', turnId: 't', content: [{ type: 'text', text: 'Parser updated' }] },
    { kind: 'turn-end', id: 'e', turnId: 't', stopReason: 'end_turn' },
    {
      kind: 'notice',
      id: 'n',
      turnId: null,
      text: 'Now on Codex private profile. Account usage limit reached.'
    }
  ]
  return { state, ctx, items }
}

it('requests a fresh-session handover without explaining a switch', () => {
  expect(HANDOFF_PROMPT).not.toMatch(/account|usage|limit|another agent/i)
  for (const detail of ['goal', 'done', 'left', 'files touched', 'verify', 'open questions'])
    expect(HANDOFF_PROMPT).toContain(detail)
  expect(HANDOFF_PROMPT).toContain('fresh session')
})

it('asks before acting on a Smart Compact handover without explaining accounts', () => {
  const continuation = `${en.prompts.continueFromHandover} ${en.prompts.continueAfterCompact}`
  for (const prompt of [
    en.prompts.handover.replace('{target}', en.prompts.smartTarget),
    en.prompts.handover.replace('{target}', en.prompts.freshTarget),
    continuation,
    en.prompts.continueAfterCompact
  ])
    expect(prompt).not.toMatch(/account|usage|limit|switch|another agent/i)
  expect(en.prompts.continueAfterCompact).toMatch(
    /ask the operator whether to proceed, and wait for their answer/
  )
  expect(continuation).toMatch(/ask the operator whether to proceed, and wait for their answer/)
})

it('continues the task without identifying its previous agent', () => {
  const prompt = transferPrompt(continuation)
  expect(prompt).not.toMatch(/another agent|codex/i)
  for (const text of Object.values(continuation)) expect(prompt).toContain(text)
  expect(prompt).toContain('Check the current state of the files, then continue.')
})

it('reads only conversation items and status', () => {
  const { state, ctx, items } = fixture()
  const result = readSession(state, items, ctx, { id: 'b', limit: 5 })
  expect(result).not.toHaveProperty('pausedUntil')
  expect(result.status).toBe('idle')
  expect(result.items).toEqual([
    { kind: 'user', text: 'Fix parser' },
    { kind: 'thought', text: 'Inspect parser' },
    { kind: 'tool', text: 'Parser source' },
    { kind: 'agent', text: 'Parser updated' },
    { kind: 'turn-end', text: 'end_turn' }
  ])
})

it('keeps the reason Moly did not switch out of read_session', () => {
  const { state, ctx, items } = fixture()
  const reasons = Object.values(en.switching.notSwitched).map((text) =>
    text.replace('{agent}', 'Claude')
  )
  const withReasons: ChatItem[] = [
    ...items,
    ...reasons.map((text, i): ChatItem => ({ kind: 'notice', id: `why-${i}`, turnId: null, text }))
  ]
  const seen = JSON.stringify(readSession(state, withReasons, ctx, { id: 'b', limit: 50 }))
  for (const reason of reasons) expect(seen).not.toContain(reason)
})

it('the linked-ticket rule mentions no account, usage or limit', () => {
  const rule = linkedTicketRule({
    provider: 'linear',
    id: 'ENG-200',
    title: 'Account usage limit',
    url: 'https://linear.app/acme/issue/ENG-200/account-usage-limit'
  })
  expect(rule).toContain('ENG-200')
  expect(rule).not.toMatch(/account|usage|limit|switch|another agent/i)
})

it('the Linear and conversation search descriptions and errors mention no account, usage or limit', () => {
  const texts = [...Object.values(en.linear.tools), ...Object.values(en.comms.searchConversations)]
  expect(texts).toEqual(
    expect.arrayContaining([
      en.linear.tools.noKey,
      en.linear.tools.keyRejected,
      en.linear.tools.readDescription,
      en.linear.tools.imageDescription,
      en.linear.tools.createDescription,
      en.linear.tools.updateDescription,
      en.linear.tools.commentDescription,
      en.linear.tools.relateDescription,
      en.linear.tools.attachDescription
    ])
  )
  for (const text of texts) expect(text).not.toMatch(/account|usage|limit|switch|another agent/i)
})

it('question guidance and reply generation mention no account, usage or limit', () => {
  for (const text of [
    en.prompts.questionRule,
    en.prompts.generateReplies,
    en.prompts.operatorWait,
    en.prompts.askBackground
  ])
    expect(text).not.toMatch(/account|usage|limit|switch|another agent/i)
})

it('the install hint after freeing packages mentions no account, usage or limit', () => {
  expect(en.prompts.installPackages).toMatch(/install the project's packages/i)
  expect(en.prompts.installPackages).not.toMatch(/account|usage|limit|switch|another agent/i)
})

describe('with Moly in another language', () => {
  afterEach(() => setLanguage('en'))

  async function sameAsEnglish<T>(read: () => T | Promise<T>): Promise<T> {
    setLanguage('en')
    const english = await read()
    setLanguage('ru')
    expect(t('settings.title')).toBe(`${RU_MARK}${en.settings.title}`)
    expect(await read()).toEqual(english)
    setLanguage('en')
    return english
  }

  const unused = <T>(): T => ({}) as T

  it('describes every Moly tool to agents in English', async () => {
    const descriptions = await sameAsEnglish(() => {
      const described: Record<string, string | undefined> = {}
      const mcp = {
        registerTool: (name: string, _shape: unknown, _run: unknown, description?: string) => {
          described[name] = description
        },
        commands: {
          add: ({ name, description }: { name: string; description?: string }) => {
            described[name] = description
          }
        }
      }
      registerMessagingTools(mcp, unused<Messenger>())
      registerLinearTools(mcp, { store: unused<StateStore>() })
      registerSpaceTools(mcp, {
        store: unused<StateStore>(),
        attention: unused<SessionManager>(),
        pulls: unused<() => PullsSnapshot>()
      })
      new WorkTools(unused<WorkToolsDeps>()).register(mcp)
      new OrchestratorTools(unused<OrchestratorToolsDeps>()).register(mcp)
      new SkillAgentTools(unused<ConstructorParameters<typeof SkillAgentTools>[0]>()).register(mcp)
      return described
    })
    expect(Object.keys(descriptions).length).toBeGreaterThan(30)
    for (const [name, text] of Object.entries(descriptions)) expect(text, name).toBeTruthy()
  })

  it('lists the core tools and returns their errors in English', async () => {
    const { state, ctx } = fixture()
    const reply = async (error: Error): Promise<{ tools: unknown; content: unknown }> => {
      const mcp = new MolylabMcp({
        server: { port: 0, route: () => {} },
        store: { get: () => state },
        sessions: { transcriptSnapshot: () => [] }
      })
      mcp.registerTool('fails', {}, async () => {
        throw error
      })
      const [serverSide, clientSide] = InMemoryTransport.createLinkedPair()
      const client = new Client({ name: 'test', version: '1' })
      await mcp.createServer(ctx).connect(serverSide)
      await client.connect(clientSide)
      try {
        const { tools } = await client.listTools()
        const { content } = await client.callTool({ name: 'fails', arguments: {} })
        return { tools, content }
      } finally {
        await client.close()
      }
    }
    const shared = await sameAsEnglish(() => reply(new LocalizedError('comms.sessionNotFound')))
    expect(shared.content).toEqual([{ type: 'text', text: en.comms.sessionNotFound }])
    await sameAsEnglish(() => reply(new HiggsfieldError('higgsfield.signedOutError')))
  })

  it('keeps the author’s language in a shared error and English for agents', () => {
    setLanguage('ru')
    const error = new LocalizedError('work.unknownItem', (say) => ({
      item: 'W9',
      items: say('work.noItems')
    }))
    expect(error.message).toBe(
      `${RU_MARK}${en.work.unknownItem.replace('{item}', 'W9').replace('{items}', `${RU_MARK}${en.work.noItems}`)}`
    )
    expect(agentErrorText(error)).toBe(
      en.work.unknownItem.replace('{item}', 'W9').replace('{items}', en.work.noItems)
    )
    expect(agentErrorText(new Error('plain'))).toBe('plain')
  })

  it('briefs and continues agents in English', async () => {
    const { state, ctx, items } = fixture()
    const goal = {
      text: 'Ship it',
      source: {
        kind: 'ticket' as const,
        ticket: { provider: 'linear' as const, id: 'ENG-1', title: 'Ship', url: 'u' }
      }
    }
    const task = { title: 'Add hello', outcome: 'You see hello', approach: 'Plainly', risks: ['x'] }
    const pull = { number: 7, url: 'https://github.com/o/r/pull/7', target: 'main' }
    await sameAsEnglish(() => [
      HANDOFF_PROMPT,
      transferPrompt(continuation),
      switchContinuation({
        turnRunning: true,
        turnEndedCleanly: false,
        turnStoppedByOperator: false,
        stopped: ['npm test'],
        queued: false,
        thenContinue: undefined,
        paused: false
      }).prompt,
      titlePrompt('Fix the parser'),
      replyPrompt(items),
      ticketPrompt({
        provider: 'linear',
        id: 'ENG-1',
        title: 'Ship',
        url: 'u',
        body: 'x'.repeat(100_000),
        state: 'Todo'
      }),
      envelope({ id: 'a', label: 'Fix parser', taskTitle: 'Fix parser' }, 'Hello'),
      turnEndReport('Fix parser', 'a', 'claude', {
        error: null,
        finalMessage: 'Done',
        started: true
      }),
      turnEndReport('Fix parser', 'a', 'claude', { error: null, finalMessage: '', started: false }),
      readSession(
        { ...state, sessions: state.sessions.map((s) => ({ ...s, hasRunTurn: true })) },
        [],
        ctx,
        { id: 'b', limit: 5 }
      ),
      plannerPrompt(goal),
      builderPrompt(goal, task, ['npm test'], { ready: true, linkedInstall: 'npm ci' }),
      builderTestLines({
        batchRunsSomething: true,
        e2eUnavailable: true,
        fixesRedRun: false,
        runAllTests: 'stops',
        testsPerTask: 'own'
      }),
      pullFixPrompt(pull, ['conflict', 'checks', 'remarks']),
      sentFixPrompt(pull, task, ['checks'])
    ])
  })

  it('gives agents their rules in English', async () => {
    const skillFlow = { name: 'Build flow', skills: ['lean-review'], fresh: {} }
    const base = {
      policy: 'pr' as const,
      hasRemote: true,
      bringsIntoLocalFolder: false,
      defaultBranch: 'main',
      branch: 'moly/x',
      ticket: {
        provider: 'linear' as const,
        id: 'ENG-200',
        title: 'Rules',
        url: 'https://linear.app/acme/issue/ENG-200/rules'
      },
      language: 'Russian',
      lessons: ['Run the tests']
    }
    await sameAsEnglish(() => [
      taskPreamble({ ...base, skillFlow }),
      taskPreamble({ ...base, hasRemote: false }),
      taskPreamble({ ...base, planner: true, skillFlow }),
      taskPreamble({ ...base, orchestrator: true }),
      taskPreamble({
        ...base,
        checker: {
          title: 'Rules',
          item: 'W1',
          skill: 'lean-review',
          material: { branch: 'moly/x', base: 'abc' },
          earlier: [{ id: 'F1', where: 'a.ts', finding: 'Too long' }]
        }
      }),
      taskPreamble({
        ...base,
        checker: { title: 'Rules', item: 'W1', skill: 'tests', material: { document: 'p.md' } }
      })
    ])
  })

  it('reports work items and their checks to agents in English', async () => {
    const item = workItem({ steps: [{ skill: 'alpha', status: 'passed', findings: 1 }] })
    const checks = {
      ...emptyChecks(),
      reports: {
        alpha: {
          fresh: false,
          findings: [
            {
              id: 'F1',
              where: 'a.ts:1',
              finding: 'Too long',
              severity: 'major' as const,
              scope: 'item' as const
            }
          ]
        }
      }
    }
    await sameAsEnglish(() => [
      fixesPrompt(item, checks),
      checkerRefusal(
        { chain: 's', item: 'W1', step: 'alpha', reminders: 0 },
        { item: 'W2', step: 'alpha' }
      ),
      planNudge({
        cleanEnd: true,
        askedUser: false,
        queued: false,
        waitingOnUser: false,
        continuing: false,
        checkedApart: new Set(),
        items: [workItem()]
      })?.text,
      editFlow({ name: 'Flow', skills: ['alpha'] }, workOf([workItem()]), ['beta', 'alpha']).line,
      agentErrorText(captured(() => findItem(workOf([workItem()]), 'W9'))),
      captured(() =>
        reportCheck(workItem(), emptyChecks(), { step: 'zeta', fresh: false, findings: [] }, [])
      ).message
    ])
  })

  it('tells the orchestrator and its planners about the board in English', async () => {
    const at = '2026-11-16T09:00:00.000Z'
    const now = new Date('2026-11-18T09:00:00.000Z')
    const files = ['a.ts', 'b.ts', 'c.ts', 'd.ts', 'e.ts']
    const planned = (id: string, shared?: string[]): PlannedTask => ({
      id,
      title: `Task ${id}`,
      dependsOn: [],
      ...TASK_PLAN,
      ...(shared ? { files: shared } : {})
    })
    const events: OrchestratorEvent[] = [
      {
        type: 'goal-added',
        at,
        goal: { id: 'g', text: 'Goal', source: { kind: 'words' }, urgent: false }
      },
      {
        type: 'tasks-planned',
        at,
        goalId: 'g',
        tasks: [planned('a'), planned('c', files), planned('b', files)]
      },
      { type: 'task-started', at, taskId: 'a', molyTaskId: 'wt-a' },
      { type: 'task-step-reached', at, taskId: 'a', step: 'checking' },
      { type: 'task-step-reached', at, taskId: 'a', step: 'ready' },
      { type: 'task-step-reached', at, taskId: 'a', step: 'merged' },
      { type: 'task-started', at, taskId: 'c', molyTaskId: 'wt-c' }
    ]
    const board = events.reduce(reduceOrchestrator, newOrchestrator('p', []))
    const draft = {
      id: 'a',
      title: 'A',
      outcome: 'o',
      approach: 'p',
      risks: [],
      complexity: 3,
      after: ['a', 'zz']
    }
    const builds = (task: { builder: Run }): Run => task.builder
    const [merged, , queued] = await sameAsEnglish(() => [
      explainTask(board, 'a', null, now, builds),
      orchestratorStatus(board, now, builds),
      explainTask(board, 'b', null, now, builds),
      putAsideRefusal(findTask(board, 'a'), now, board),
      checkPlan([draft, draft]),
      planDocument('Goal', board.tasks),
      fixGoalText(board, ['parser test'], null)
    ])
    expect(JSON.stringify(merged)).toContain(en.orchestrator.landed.main)
    expect(queued).toMatchObject({ state: 'queued' })
  })

  it('tells an agent the author’s answer and a refused direct edit in English', async () => {
    const replies = new QuickReplies(
      () => {},
      () => {}
    )
    replies.restore('a', {
      id: 'q',
      question: 'Which colour?',
      replies: [],
      kind: 'generated',
      loading: false
    })
    const refusedEdit = (): PlannedEdit =>
      planDirectEdit(
        'export const B = () => <button className="px-2 px-4">B</button>;\n',
        {
          file: 'src/B.tsx',
          line: 1,
          tag: 'button',
          classes: ['px-2', 'px-4'],
          text: 'B',
          inlineStyle: [],
          shared: null,
          producerCount: 1
        },
        { property: 'paddingX', token: { category: 'spacing', name: '6', value: '1.5rem' } },
        { tailwind: 4, tokens: [], unavailable: [], unresolved: [] }
      )
    const instruction = (): string => {
      const edit = refusedEdit()
      if (edit.ok) throw new Error('Expected a refused edit')
      return edit.instruction
    }
    await sameAsEnglish(() => [replies.restoredAnswer('a', 'Blue'), instruction()])
    setLanguage('ru')
    expect(refusedEdit()).toMatchObject({ message: `${RU_MARK}${en.directEdit.notInTheme}` })
  })

  it('writes the git guards agents run into in English', async () => {
    const root = await mkdtemp(join(tmpdir(), 'moly-guards-'))
    try {
      await sameAsEnglish(async () => {
        await installGuards(guardPaths(root))
        const shims = await readdir(join(root, 'shims'))
        const files = [
          'hooks/molylab-hook',
          'guards/codex.rules',
          'guards/codex',
          ...shims.map((name) => `shims/${name}`)
        ]
        return Promise.all(files.map((file) => readFile(join(root, file), 'utf8')))
      })
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  it('adds the Higgsfield plan hint in English', async () => {
    const refusal: CallToolResult = {
      isError: true,
      content: [{ type: 'text', text: 'Error starting generation: Requires basic plan or higher.' }]
    }
    await sameAsEnglish(() =>
      enrichHiggsfieldResult('generate_image', refusal, fetch, new AbortController().signal)
    )
  })
})

function captured(run: () => unknown): Error {
  try {
    run()
  } catch (error) {
    if (error instanceof Error) return error
  }
  throw new Error('Expected an error')
}
