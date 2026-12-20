import { CommandRefusal, CommandUnavailable } from '../../shared/localized-error'
import { isDeepStrictEqual } from 'node:util'
import { z } from 'zod'
import { shorten } from '../../shared/latest-sentence'
import { byId } from '../../shared/by-id'
import { COMPLEXITY_MAX, runWithFreeAccount } from '../../shared/orchestrator/builders'
import { MAX_GOAL_CHARS, MAX_TITLE_CHARS } from '../../shared/orchestrator/goal-text'
import { proposeSplit, type SendGroup } from '../../shared/orchestrator/sending'
import {
  FAST_MODE_CHOICES,
  fastModeChoice,
  type FastModeChoice,
  type OrchestratorSettingsChange
} from '../../shared/orchestrator/state'
import { projectOfSession } from '../../shared/sessions'
import { listsAccount } from '../../shared/start-accounts'
import type { AgentKind, TicketRef } from '../../shared/types'
import type { en } from '../../renderer/src/strings/en'
import { tEnglish } from '../../renderer/src/strings/t'
import type { SessionManager } from '../agents/session-manager'
import type { MolylabContext, MolylabMcp } from '../comms/molylab-mcp'
import type { StateStore } from '../store'
import { heldGoalIds } from '../../shared/orchestrator/hold'
import { holdEffect, resumeEffect, startedBetween } from '../../shared/orchestrator/hold-effect'
import { reprioritiseEvents } from './commands'
import { NoFastModeReset, withoutFastMode, workSessions } from '../../shared/orchestrator/fast-mode'
import { orchestratorConversation, type GoalInput } from './flow'
import type { Orchestrators } from './orchestrators'
import { settingsShape, whoBuildsRule } from './schema'
import {
  explainTask,
  goalDetail,
  findTask,
  goalLine,
  nextGoals,
  orchestratorStatus,
  taskSummary,
  type Builds,
  type OrchestratorStatus
} from './views'
import type { OrchestratorWork } from './work'

const MAX_ID = 200
const MAX_LINE = 2000
const MAX_TASKS = 30
const MAX_FILES = 200
const id = z.string().trim().min(1).max(MAX_ID)
const line = z.string().trim().min(1).max(MAX_LINE)
const title = z.string().trim().min(1).max(MAX_TITLE_CHARS)

const planSummary = z.object(
  { line, details: line },
  { error: () => tEnglish('orchestrator.agent.planner.refused.summaryMissing') }
)

const draftTask = z.object({
  id,
  title,
  outcome: line,
  approach: z.string().trim().max(MAX_LINE),
  risks: z.array(line).max(MAX_TASKS).default([]),
  complexity: z.int().min(1).max(COMPLEXITY_MAX),
  files: z.array(line).max(MAX_FILES).optional(),
  after: z.array(id).max(MAX_TASKS).default([])
})

const { runAllTests, testsPerTask, tasksAtOnce, mergeOnItsOwn, decideQuestionsAfterMinutes } =
  settingsShape

// Only the settings the author changes from the chat; app-wide and other settings stay out of reach.
const settingChange = z.discriminatedUnion('setting', [
  z.object({ setting: z.literal('whoBuilds'), value: whoBuildsRule }),
  z.object({ setting: z.literal('runAllTests'), value: runAllTests }),
  z.object({ setting: z.literal('testsPerTask'), value: testsPerTask }),
  z.object({ setting: z.literal('tasksAtOnce'), value: tasksAtOnce }),
  z.object({ setting: z.literal('mergeOnItsOwn'), value: mergeOnItsOwn }),
  z.object({
    setting: z.literal('decideQuestionsAfterMinutes'),
    value: decideQuestionsAfterMinutes
  }),
  z.object({
    setting: z.literal('alwaysAskBefore'),
    value: settingsShape.alwaysAskBefore.refine(
      (reasons) => new Set(reasons).size === reasons.length
    )
  }),
  z.object({ setting: z.literal('fastMode'), value: z.enum(FAST_MODE_CHOICES) })
])

const orchestratorInput = {
  changeSetting: { change: settingChange },
  addGoal: {
    goal: z.string().trim().min(1).max(MAX_GOAL_CHARS).optional(),
    ticket: id.optional(),
    urgent: z.boolean().optional()
  },
  reprioritise: { goal: id, urgent: z.boolean().optional(), place: z.int().min(1).optional() },
  task: { task: id },
  goal: { goal: id },
  holdGoals: { goals: z.array(id).min(1).max(MAX_TASKS) },
  resumeGoals: { goals: z.union([z.literal('all'), z.array(id).min(1).max(MAX_TASKS)]) },
  changePlan: {
    goal: id,
    changes: z.string().trim().min(1).max(MAX_GOAL_CHARS),
    onlyNotStarted: z.boolean().optional()
  },
  submitPlan: { tasks: z.array(draftTask).min(1).max(MAX_TASKS), summary: planSummary },
  openPulls: { split: z.array(z.array(id).min(1).max(MAX_TASKS)).min(1).max(MAX_TASKS).optional() },
  mergePull: { pull: z.int().positive() },
  fixPull: { pull: z.int().positive(), task: id },
  giveGoal: {
    title,
    details: z.string().trim().max(MAX_GOAL_CHARS).default('')
  }
}

type FastModeChanged = { setting: 'fastMode' } & (
  { alreadySet: FastModeChoice } | { before: FastModeChoice; after: FastModeChoice }
) & {
    until?: string
    withoutFastMode?: { session: string; agent: AgentKind }[]
  }

export interface OrchestratorToolsDeps {
  store: Pick<StateStore, 'get'>
  orchestrators: Pick<Orchestrators, 'canAct' | 'get' | 'dispatch'>
  work: Pick<
    OrchestratorWork,
    | 'addGoal'
    | 'putAside'
    | 'cancelGoal'
    | 'holdGoals'
    | 'resumeGoals'
    | 'deleteGoal'
    | 'handOverGoal'
    | 'resume'
    | 'retry'
    | 'acceptOrWait'
    | 'stopFullRun'
    | 'runAllTests'
    | 'changePlan'
    | 'submitPlan'
    | 'sendingCarries'
    | 'sendPulls'
    | 'mergeSent'
    | 'fixSent'
    | 'changeSettings'
    | 'setFastMode'
    | 'testProgress'
  >
  sessions: Pick<SessionManager, 'getOptions'>
  readTicket: (projectId: string, key: string) => Promise<TicketRef>
  readyCommit: () => string | null
  softRestart: () => void
  now?: () => Date
}

// The orchestrator's agent changes its orchestrator only through these tools, and a planner gives
// its plan only through submit_plan.
export class OrchestratorTools {
  // The split last proposed per project, in the conversation it was proposed in: it opens only
  // from there, once the author has written since.
  private readonly proposals = new Map<
    string,
    { groups: SendGroup[]; sessionId: string; answered: boolean }
  >()

  // Sessions whose turn going now the author started with a message of their own.
  private readonly authorTurns = new Set<string>()

  constructor(private readonly d: OrchestratorToolsDeps) {}

  turnStarted(sessionId: string, byAuthor: boolean): void {
    if (!byAuthor) {
      this.authorTurns.delete(sessionId)
      return
    }
    this.authorTurns.add(sessionId)
    for (const proposal of this.proposals.values())
      if (proposal.sessionId === sessionId) proposal.answered = true
  }

  register(mcp: Pick<MolylabMcp, 'registerTool'>): void {
    const available = (ctx: MolylabContext): boolean => this.projectOf(ctx) !== null
    const reads = { available, access: 'read', area: 'orchestrator' } as const
    const writes = { available, access: 'write', area: 'orchestrator' } as const
    const describe = (key: keyof typeof en.orchestrator.agent.tools): string =>
      tEnglish(`orchestrator.agent.tools.${key}`)
    mcp.registerTool(
      'orchestrator_status',
      {},
      async (ctx) => this.status(this.caller(ctx)),
      describe('status'),
      reads
    )
    mcp.registerTool(
      'add_goal',
      orchestratorInput.addGoal,
      (ctx, input) => this.addGoal(this.caller(ctx), input),
      describe('addGoal'),
      writes
    )
    mcp.registerTool(
      'reprioritise',
      orchestratorInput.reprioritise,
      async (ctx, input) => {
        const projectId = this.caller(ctx)
        const at = this.now().toISOString()
        for (const event of reprioritiseEvents(this.d.orchestrators.get(projectId), input, at))
          this.d.orchestrators.dispatch(projectId, event)
        const { goals } = this.status(projectId)
        return { goals: goals.map(({ id, text, urgent }) => ({ id, text, urgent })) }
      },
      describe('reprioritise'),
      writes
    )
    const command = (
      name: string,
      key: keyof typeof en.orchestrator.agent.tools,
      change: (projectId: string, taskId: string, byAuthor: boolean) => Promise<void>
    ): void =>
      mcp.registerTool(
        name,
        orchestratorInput.task,
        async (ctx, { task }) => {
          const projectId = this.caller(ctx)
          await change(projectId, task, this.authorTurns.has(ctx.callerSessionId))
          const state = this.d.orchestrators.get(projectId)
          return taskSummary(state, findTask(state, task), this.now(), this.builds(projectId))
        },
        describe(key),
        writes
      )
    mcp.registerTool(
      'hold_goals',
      orchestratorInput.holdGoals,
      async (ctx, { goals }) => this.holdGoals(this.caller(ctx), ctx.callerSessionId, goals),
      describe('holdGoals'),
      writes
    )
    mcp.registerTool(
      'resume_goals',
      orchestratorInput.resumeGoals,
      async (ctx, { goals }) => this.resumeGoals(this.caller(ctx), ctx.callerSessionId, goals),
      describe('resumeGoals'),
      writes
    )
    command('put_aside_task', 'putAside', (projectId, task) =>
      this.d.work.putAside(projectId, task)
    )
    mcp.registerTool(
      'cancel_goal',
      orchestratorInput.goal,
      async (ctx, { goal }) => {
        const projectId = this.caller(ctx)
        await this.d.work.cancelGoal(projectId, goal)
        return { cancelled: goal }
      },
      describe('cancelGoal'),
      writes
    )
    mcp.registerTool(
      'delete_goal',
      orchestratorInput.goal,
      async (ctx, { goal }) => {
        const projectId = this.caller(ctx)
        await this.d.work.deleteGoal(projectId, goal)
        return { deleted: goal }
      },
      describe('deleteGoal'),
      writes
    )
    command('resume_task', 'resume', (projectId, task) => this.d.work.resume(projectId, task))
    command('retry_task', 'retry', (projectId, task, byAuthor) =>
      this.d.work.retry(projectId, task, byAuthor)
    )
    mcp.registerTool(
      'stop_full_run',
      {},
      async (ctx) => {
        const projectId = this.caller(ctx)
        await this.d.work.stopFullRun(projectId)
        return { fullRun: this.d.orchestrators.get(projectId).fullRun }
      },
      describe('stopFullRun'),
      writes
    )
    mcp.registerTool(
      'run_full_run',
      {},
      async (ctx) => {
        const projectId = this.caller(ctx)
        await this.d.work.runAllTests(projectId)
        return { fullRun: this.d.orchestrators.get(projectId).fullRun }
      },
      describe('runFullRun'),
      writes
    )
    mcp.registerTool(
      'accept_task',
      orchestratorInput.task,
      async (ctx, { task }) => {
        const projectId = this.caller(ctx)
        if (!this.authorTurns.has(ctx.callerSessionId))
          throw new CommandRefusal(tEnglish('orchestrator.agent.refused.acceptNotAsked'))
        const inTheWay = await this.d.work.acceptOrWait(projectId, task)
        // Joined here rather than through pathList, whose "and N more" follows the language Moly shows.
        if (inTheWay)
          throw new CommandRefusal(
            tEnglish('orchestrator.agent.refused.filesInTheWay', {
              title: inTheWay.title,
              paths: inTheWay.files.join(', ')
            })
          )
        const state = this.d.orchestrators.get(projectId)
        return taskSummary(state, findTask(state, task), this.now(), this.builds(projectId))
      },
      describe('accept'),
      writes
    )
    mcp.registerTool(
      'explain_goal',
      orchestratorInput.goal,
      async (ctx, { goal }) => {
        const projectId = this.caller(ctx)
        return goalDetail(
          this.d.orchestrators.get(projectId),
          goal,
          this.now(),
          this.builds(projectId)
        )
      },
      describe('explainGoal'),
      reads
    )
    mcp.registerTool(
      'explain_task',
      orchestratorInput.task,
      async (ctx, { task }) => {
        const projectId = this.caller(ctx)
        const state = this.d.orchestrators.get(projectId)
        const molyTaskId = findTask(state, task).molyTaskId
        const branch = this.d.store.get().tasks.find(({ id }) => id === molyTaskId)?.branch
        return explainTask(state, task, branch ?? null, this.now(), this.builds(projectId))
      },
      describe('explain'),
      reads
    )
    mcp.registerTool(
      'change_plan',
      orchestratorInput.changePlan,
      async (ctx, { goal, changes, onlyNotStarted }) => {
        const projectId = this.caller(ctx)
        await this.d.work.changePlan(projectId, goal, changes, onlyNotStarted)
        return { goal: this.goalView(projectId, goal) }
      },
      describe('changePlan'),
      writes
    )
    mcp.registerTool(
      'propose_pull_requests',
      {},
      async (ctx) => {
        const projectId = this.caller(ctx)
        const groups = proposeSplit(
          this.d.orchestrators.get(projectId),
          await this.d.work.sendingCarries(projectId)
        )
        if (groups.length === 0)
          throw new CommandRefusal(tEnglish('orchestrator.send.refused.nothing'))
        this.proposals.set(projectId, {
          groups,
          sessionId: ctx.callerSessionId,
          answered: false
        })
        return {
          pullRequests: groups.map(({ title, tasks }) => ({
            title,
            tasks: tasks.map(({ id, title }) => ({ id, title }))
          }))
        }
      },
      describe('proposePulls'),
      writes
    )
    mcp.registerTool(
      'open_pull_requests',
      orchestratorInput.openPulls,
      async (ctx, { split }) => {
        const projectId = this.caller(ctx)
        const proposal = this.proposals.get(projectId)
        if (proposal?.sessionId !== ctx.callerSessionId)
          throw new CommandRefusal(tEnglish('orchestrator.send.refused.noProposal'))
        if (!proposal.answered)
          throw new CommandRefusal(tEnglish('orchestrator.send.refused.unconfirmed'))
        const sent = await this.d.work.sendPulls(
          projectId,
          split ?? proposal.groups.map(({ tasks }) => tasks.map(({ id }) => id))
        )
        // Once opened, a pull request is never opened again from the same answer.
        this.proposals.delete(projectId)
        return { opened: sent.map(({ title, url, taskIds }) => ({ title, url, tasks: taskIds })) }
      },
      describe('openPulls'),
      writes
    )
    mcp.registerTool(
      'merge_pull_request',
      orchestratorInput.mergePull,
      async (ctx, { pull }) => {
        const projectId = this.caller(ctx)
        // Merging on GitHub is the author's call, never the agent's own.
        if (!this.authorTurns.has(ctx.callerSessionId))
          throw new CommandRefusal(tEnglish('orchestrator.sentPull.refused.notAsked'))
        await this.d.work.mergeSent(projectId, pull)
        return { merged: pull }
      },
      describe('mergePull'),
      writes
    )
    mcp.registerTool(
      'fix_pull_request',
      orchestratorInput.fixPull,
      async (ctx, { pull, task }) => {
        const projectId = this.caller(ctx)
        if (!this.authorTurns.has(ctx.callerSessionId))
          throw new CommandRefusal(tEnglish('orchestrator.sentPull.refused.fixNotAsked'))
        await this.d.work.fixSent(projectId, pull, task)
        return { fixing: { pull, task } }
      },
      describe('fixPull'),
      writes
    )
    mcp.registerTool(
      'change_setting',
      orchestratorInput.changeSetting,
      async (ctx, { change }) => {
        const projectId = this.caller(ctx)
        if (!this.authorTurns.has(ctx.callerSessionId))
          throw new CommandRefusal(tEnglish('orchestrator.agent.refused.settingNotAsked'))
        if (change.setting === 'fastMode') return this.changeFastMode(projectId, change.value)
        const { setting, value } = change
        const before = this.d.orchestrators.get(projectId).settings[setting]
        if (isDeepStrictEqual(before, value)) return { setting, alreadySet: value }
        const after: OrchestratorSettingsChange = { [setting]: value }
        await this.d.work.changeSettings(projectId, after, { [setting]: before })
        return { setting, before, after: value }
      },
      describe('changeSetting'),
      writes
    )
    mcp.registerTool(
      'update_moly',
      {},
      async (ctx) => {
        this.caller(ctx)
        if (!this.authorTurns.has(ctx.callerSessionId))
          throw new CommandRefusal(tEnglish('orchestrator.agent.refused.updateNotAsked'))
        const commit = this.d.readyCommit()
        if (commit === null)
          throw new CommandRefusal(tEnglish('orchestrator.agent.refused.noUpdate'))
        return { updating: commit }
      },
      describe('updateMoly'),
      { ...writes, afterReply: () => this.d.softRestart() }
    )
    mcp.registerTool(
      'submit_plan',
      orchestratorInput.submitPlan,
      async (ctx, { tasks, summary }) => {
        const projectId = this.plannerOf(ctx)
        if (projectId === null) throw new CommandUnavailable(tEnglish('comms.toolUnavailable'))
        const taken = await this.d.work.submitPlan(projectId, ctx.callerSessionId, tasks, summary)
        return { plan: tEnglish(`orchestrator.agent.planner.taken.${taken}`) }
      },
      tEnglish('orchestrator.agent.planner.tool'),
      { ...writes, available: (ctx) => this.plannerOf(ctx) !== null }
    )
    mcp.registerTool(
      'give_to_orchestrator',
      orchestratorInput.giveGoal,
      async (ctx, { title, details }) => {
        const projectId = this.giverOf(ctx)
        if (projectId === null) throw new CommandUnavailable(tEnglish('comms.toolUnavailable'))
        const goalId = await this.d.work.handOverGoal(ctx.callerSessionId, title, details)
        return { goal: this.goalView(projectId, goalId) }
      },
      describe('giveGoal'),
      { ...writes, available: (ctx) => this.giverOf(ctx) !== null }
    )
  }

  private async addGoal(
    projectId: string,
    input: { goal?: string; ticket?: string; urgent?: boolean }
  ): Promise<unknown> {
    const goalId = await this.d.work.addGoal(projectId, await this.goalInput(projectId, input))
    return { goal: this.goalView(projectId, goalId) }
  }

  private async holdGoals(projectId: string, sessionId: string, asked: string[]): Promise<unknown> {
    if (!this.authorTurns.has(sessionId))
      throw new CommandRefusal(tEnglish('orchestrator.agent.refused.holdNotAsked'))
    const before = this.d.orchestrators.get(projectId)
    const goalIds = [...new Set(asked)]
    await this.d.work.holdGoals(projectId, goalIds)
    const after = this.d.orchestrators.get(projectId)
    const { stopped, freedSlots } = holdEffect(before, after)
    return {
      held: goalIds.map((goalId) => ({
        ...goalLine(after, goalId),
        stopped: stopped.filter((task) => task.goalId === goalId).map(({ title }) => title)
      })),
      freedSlots,
      ...this.whatGoesNext(before, after)
    }
  }

  private async resumeGoals(
    projectId: string,
    sessionId: string,
    asked: 'all' | string[]
  ): Promise<unknown> {
    if (!this.authorTurns.has(sessionId))
      throw new CommandRefusal(tEnglish('orchestrator.agent.refused.resumeNotAsked'))
    const before = this.d.orchestrators.get(projectId)
    const held = heldGoalIds(before)
    if (asked === 'all' && held.size === 0)
      throw new CommandRefusal(tEnglish('orchestrator.agent.refused.nothingHeld'))
    const goalIds = new Set(asked === 'all' ? held : asked)
    const inOrder = before.goals.filter(({ id }) => goalIds.has(id)).map(({ id }) => id)
    await this.d.work.resumeGoals(projectId, [...goalIds])
    const after = this.d.orchestrators.get(projectId)
    const { wentOn, waiting } = resumeEffect(before, after, goalIds)
    return {
      resumed: inOrder.map((goalId) => goalLine(after, goalId)),
      wentOn: wentOn.map(({ title }) => title),
      waitingForASlot: waiting.map(({ title }) => title),
      ...this.whatGoesNext(before, after)
    }
  }

  // The tasks that started in the slots a hold or resume freed, and the goals that wait next.
  private whatGoesNext(
    before: ReturnType<Orchestrators['get']>,
    after: ReturnType<Orchestrators['get']>
  ): { started: { id: string; title: string }[]; next: { id: string; text: string }[] } {
    return {
      started: startedBetween(before, after).map(({ id, title }) => ({ id, title })),
      next: nextGoals(after)
    }
  }

  private async goalInput(
    projectId: string,
    { goal, ticket, urgent = false }: { goal?: string; ticket?: string; urgent?: boolean }
  ): Promise<GoalInput> {
    if (goal !== undefined && ticket === undefined) return { text: goal, urgent }
    if (ticket === undefined || goal !== undefined)
      throw new CommandRefusal(tEnglish('orchestrator.agent.refused.goalOrTicket'))
    const ref = await this.d.readTicket(projectId, ticket)
    return { text: ref.title, source: { kind: 'ticket', ticket: ref }, urgent }
  }

  // Only the conversation the orchestrator recorded, or the session that carries it on after a
  // handover, gets these tools; other sessions in its worktree do not.
  private projectOf(ctx: MolylabContext): string | null {
    const home = this.homeOf(ctx)
    if (home === null) return null
    const recorded = this.d.orchestrators.get(home.projectId).sessionId
    const conversation = orchestratorConversation(this.d.store.get(), recorded)
    return conversation === ctx.callerSessionId ? home.projectId : null
  }

  private plannerOf(ctx: MolylabContext): string | null {
    const home = this.homeOf(ctx)
    return home?.planner ? home.projectId : null
  }

  // Any session of a project with an orchestrator, outside the orchestrator's home worktree: the
  // orchestrator's own conversation and its planners never hand work to themselves.
  private giverOf(ctx: MolylabContext): string | null {
    const caller = this.callerIn(ctx)
    return caller && !caller.home ? caller.projectId : null
  }

  private goalView(projectId: string, goalId: string): OrchestratorStatus['goals'][number] {
    const goal = goalDetail(
      this.d.orchestrators.get(projectId),
      goalId,
      this.now(),
      this.builds(projectId)
    )
    return { ...goal, text: shorten(goal.text, 300) }
  }

  private status(projectId: string): OrchestratorStatus {
    return orchestratorStatus(
      this.d.orchestrators.get(projectId),
      this.now(),
      this.builds(projectId),
      this.d.work.testProgress().fullRuns[projectId]
    )
  }

  private builds(projectId: string): Builds {
    const { whoBuilds } = this.d.orchestrators.get(projectId).settings
    const state = this.d.store.get()
    return (task) =>
      runWithFreeAccount(task, whoBuilds, (agent) => listsAccount(state, projectId, agent))
  }

  // The project whose orchestrator's home worktree the caller works in.
  private homeOf(ctx: MolylabContext): { projectId: string; planner: boolean } | null {
    const caller = this.callerIn(ctx)
    return caller?.home ? caller : null
  }

  // The caller's project in the caller's space, when that project has an orchestrator.
  private callerIn(
    ctx: MolylabContext
  ): { projectId: string; home: boolean; planner: boolean } | null {
    const state = this.d.store.get()
    const session = state.sessions.find(({ id }) => id === ctx.callerSessionId)
    const project = projectOfSession(state, session)
    if (!session || project?.spaceId !== ctx.spaceId || !this.d.orchestrators.canAct(project.id))
      return null
    const task = byId(state.tasks, session.taskId, 'task')
    return {
      projectId: project.id,
      home: task.orchestratorHome === true,
      planner: session.planner === true
    }
  }

  // Also says when it ends by itself and which running work has no fast mode, for the author.
  // Until the reset is chosen again each time: the reset it ends at may have moved.
  private changeFastMode(projectId: string, choice: FastModeChoice): FastModeChanged {
    const setting = 'fastMode'
    const was = this.d.orchestrators.get(projectId).settings.fastMode
    const before = fastModeChoice(was)
    let change: FastModeChanged
    if (before === choice && choice !== 'until-reset') change = { setting, alreadySet: choice }
    else {
      try {
        this.d.work.setFastMode(projectId, choice, { fastMode: was })
      } catch (error) {
        if (error instanceof NoFastModeReset)
          throw new CommandRefusal(tEnglish('orchestrator.agent.refused.noFastModeReset'), {
            cause: error
          })
        throw error
      }
      change = { setting, before, after: choice }
    }
    const fastMode = this.d.orchestrators.get(projectId).settings.fastMode
    if (!fastMode) return change
    const without = withoutFastMode(workSessions(this.d.store.get(), projectId), (id) =>
      this.d.sessions.getOptions(id)
    )
    return {
      ...change,
      ...(fastMode.until === null ? {} : { until: fastMode.until }),
      withoutFastMode: without.map(({ name, agent }) => ({ session: name, agent }))
    }
  }

  private caller(ctx: MolylabContext): string {
    const projectId = this.projectOf(ctx)
    if (projectId === null) throw new CommandUnavailable(tEnglish('comms.toolUnavailable'))
    return projectId
  }

  private now(): Date {
    return this.d.now?.() ?? new Date()
  }
}
