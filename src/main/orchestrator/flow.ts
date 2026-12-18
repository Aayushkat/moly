import {
  FABLE_RUN,
  runWithFreeAccount,
  type Run,
  type WhoBuilds
} from '../../shared/orchestrator/builders'
import type { Landing } from '../../shared/orchestrator/landing'
import { hasFreeAccount, startAccounts, type AccountUsage } from '../../shared/start-accounts'
import { fixesFailedE2e } from '../../shared/orchestrator/full-run'
import type {
  GoalSource,
  OrchestratorEvent,
  OrchestratorGoal,
  OrchestratorSettings,
  OrchestratorState,
  OrchestratorTask,
  PullFix,
  TaskPull
} from '../../shared/orchestrator/state'
import { plainText, shorten } from '../../shared/latest-sentence'
import { withoutWave } from '../../shared/orchestrator/linear-work'
import { folderRefusal } from '../../shared/orchestrator/merging'
import {
  AGENT_KINDS,
  type AgentKind,
  type AppState,
  type Session,
  type TurnEnd
} from '../../shared/types'
import { t, tEnglish } from '../../renderer/src/strings/t'
import { LocalizedError } from '../../shared/localized-error'
import { classifyTurnError } from '../limits/live-event'
import { splitLines } from '../../shared/lines'
import { pathList } from '../../shared/git-paths'
import { messageOf } from '../../shared/errors'
import { redactSecrets, withoutFolders } from '../diagnostics/redact'

const GOAL_NAME_MAX = 60
const NO_CHANGE_REASON_MAX = 300
const START_ERROR_MAX = 160
// What npm init writes when a project has no tests.
const NPM_PLACEHOLDER = 'no test specified'

export interface GoalInput {
  text: string
  source?: GoalSource
  urgent?: boolean
}

// A goal starts its life waiting for its planner.
export function goalEvent(input: GoalInput, goalId: string, at: string): OrchestratorEvent {
  const goal = input.text.trim()
  if (!goal) throw new LocalizedError('orchestrator.goalEmpty')
  const source: GoalSource = input.source ?? { kind: 'words' }
  const ticket = source.kind === 'ticket' ? source.ticket : null
  const title = ticket ? withoutWave(ticket.title) : goal
  return {
    type: 'goal-added',
    at,
    goal: {
      id: goalId,
      text: title,
      source: ticket ? { kind: 'ticket', ticket: { ...ticket, title } } : source,
      urgent: input.urgent ?? false
    }
  }
}

// The goal as an agent reads it: the author's words, or the ticket to read first.
function goalBrief({ text, source }: Pick<OrchestratorGoal, 'text' | 'source'>): string {
  if (source.kind !== 'ticket') return text
  const { id, title, url } = source.ticket
  return tEnglish('orchestrator.agent.ticketGoal', { id, title, url })
}

export function plannerPrompt(goal: Pick<OrchestratorGoal, 'text' | 'source'>): string {
  return tEnglish('orchestrator.agent.planner.prompt', { goal: goalBrief(goal) })
}

export function plannerName({ text }: Pick<OrchestratorGoal, 'text'>): string {
  return t('orchestrator.plannerName', { goal: shorten(splitLines(text)[0], GOAL_NAME_MAX) })
}

// A planner with the plan check also hears how remarks on its plan come back.
export function plannerRules(checked: boolean, language: string): string[] {
  const lines = checked
    ? (['role', 'tool', 'summary', 'checks'] as const)
    : (['role', 'tool', 'summary'] as const)
  return lines.map((line) => tEnglish(`orchestrator.agent.planner.preamble.${line}`, { language }))
}

// A builder leaves the whole suite to Moly Lab only when the batch run covers it: the run has steps,
// is on, the task's own tests are the ones run per task, and the task does not fix a red run, which
// is sent without the suite running first.
export function builderTestLines(o: {
  batchRunsSomething: boolean
  e2eUnavailable: boolean
  fixesRedRun: boolean
  runAllTests: OrchestratorSettings['runAllTests']
  testsPerTask: OrchestratorSettings['testsPerTask']
}): string[] {
  const leavesSuite =
    o.batchRunsSomething && !o.fixesRedRun && o.runAllTests !== 'off' && o.testsPerTask === 'own'
  return [
    tEnglish('orchestrator.agent.builder.ownTests'),
    ...(o.e2eUnavailable ? [tEnglish('orchestrator.agent.builder.e2eUnavailable')] : []),
    ...(o.e2eUnavailable && o.batchRunsSomething && o.runAllTests !== 'off'
      ? [tEnglish('orchestrator.agent.builder.e2eBatchRun')]
      : []),
    ...(leavesSuite ? [tEnglish('orchestrator.agent.builder.notWholeSuite')] : [])
  ]
}

export interface BuilderDependencies {
  // Moly Lab set the worktree's dependencies up and that setup did not fail.
  ready: boolean
  // The install command, while the worktree's node_modules links to the main folder's.
  linkedInstall: string | null
}

// The goal first, then the one task of it this builder takes on, then the tests it runs itself.
export function builderPrompt(
  goal: Pick<OrchestratorGoal, 'text' | 'source'>,
  task: Pick<OrchestratorTask, 'title' | 'outcome' | 'approach' | 'risks'>,
  tests: readonly string[],
  dependencies: BuilderDependencies
): string {
  const { ready, linkedInstall } = dependencies
  const lines = [
    tEnglish('orchestrator.agent.builder.title', { title: task.title }),
    task.outcome && tEnglish('orchestrator.agent.builder.outcome', { outcome: task.outcome }),
    task.approach && tEnglish('orchestrator.agent.builder.approach', { approach: task.approach }),
    task.risks.length > 0 &&
      tEnglish('orchestrator.agent.builder.risks', { risks: task.risks.join('; ') }),
    ready && tEnglish('orchestrator.agent.builder.dependenciesReady'),
    linkedInstall &&
      tEnglish('orchestrator.agent.builder.linkedModules', { command: linkedInstall })
  ].filter((line) => typeof line === 'string' && line !== '')
  return tEnglish('orchestrator.builderPrompt', {
    goal: goalBrief(goal),
    task: lines.join('\n'),
    tests: tests.join(' ')
  })
}

export function orchestratorRules(language: string): string[] {
  const lines = [
    'role',
    'language',
    'tools',
    'sessions',
    'status',
    'tests',
    'plans',
    'explain',
    'waits',
    'questions',
    'refusals',
    'sending'
  ] as const
  return lines.map((line) => tEnglish(`orchestrator.agent.preamble.${line}`, { language }))
}

const live = (session: Session): boolean =>
  !session.removing && !session.archivedAt && !session.supersededBy

// The orchestrator's conversation: the recorded session while it lives, or the live session that
// carries it on after handovers; null when that chain ends in nothing live.
export function orchestratorConversation(state: AppState, recorded: string | null): string | null {
  const seen = new Set<string>()
  let session = state.sessions.find(({ id }) => id === recorded)
  while (session?.supersededBy && !seen.has(session.id)) {
    seen.add(session.id)
    const next = session.supersededBy
    session = state.sessions.find(({ id }) => id === next)
  }
  return session && live(session) ? session.id : null
}

// The most recent live session of the project's home worktree, for a board that records none.
export function homeConversation(state: AppState, projectId: string): string | null {
  const home = state.tasks.find((task) => task.projectId === projectId && task.orchestratorHome)
  const open = state.sessions
    .filter((session) => session.taskId === home?.id && live(session))
    .sort((a, b) => b.lastActiveAt.localeCompare(a.lastActiveAt))
  return open[0]?.id ?? null
}

// Where the orchestrator's conversation lives: a live session, a home task that needs a new one,
// or nothing yet.
export function orchestratorHome(
  state: AppState,
  projectId: string,
  recorded: string | null
): { sessionId: string } | { taskId: string } | null {
  const home = state.tasks.find((task) => task.projectId === projectId && task.orchestratorHome)
  if (!home) return null
  const sessionId = orchestratorConversation(state, recorded)
  const session = state.sessions.find(({ id }) => id === sessionId)
  return session?.taskId === home.id ? { sessionId: session.id } : { taskId: home.id }
}

// The orchestrator talks on Claude's largest model; another agent keeps its own default.
export function orchestratorModel(agent: AgentKind): string | null {
  return agent === 'claude' ? 'opus' : null
}

// The agent the project's new sessions would get first.
export function builderAgent(state: AppState, projectId: string): AgentKind {
  return AGENT_KINDS.find((kind) => startAccounts(state, projectId, kind).length > 0) ?? 'claude'
}

// The run that builds the task now: its own, or the one that takes over while its agent has no
// free account. A task fixing failed e2e tests goes to Fable while Claude has a free account, as
// Claude's sessions can start the app.
export function builderNow(
  state: AppState,
  projectId: string,
  whoBuilds: WhoBuilds,
  task: Pick<OrchestratorTask, 'builder' | 'complexity'>,
  goal: Pick<OrchestratorGoal, 'source'>,
  limits: AccountUsage
): Run {
  const free = (agent: AgentKind): boolean => hasFreeAccount(state, projectId, agent, limits)
  if (fixesFailedE2e(goal.source) && free('claude')) return FABLE_RUN
  return runWithFreeAccount(task, whoBuilds, free)
}

// The goal whose plan this session is making, or whose plan it gave is being checked, following
// the session that carries it on after a handover.
export function plannedBy(
  appState: AppState,
  state: OrchestratorState,
  sessionId: string,
  planState: 'planning' | 'checking' = 'planning'
): OrchestratorGoal | undefined {
  return state.goals.find(
    ({ plan }) =>
      plan.state === planState &&
      plan.plannerSessionId !== null &&
      orchestratorConversation(appState, plan.plannerSessionId) === sessionId
  )
}

// Planner sessions in the project's home worktree that plan no goal any more: their goal was
// planned, failed or went to another planner.
export function stalePlanners(appState: AppState, state: OrchestratorState): Session[] {
  const planners = new Set(
    state.goals.flatMap(({ plan }) =>
      plan.state === 'planning' || plan.state === 'checking' || plan.state === 'proposed'
        ? [orchestratorConversation(appState, plan.plannerSessionId)]
        : []
    )
  )
  const home = appState.tasks.find(
    (task) => task.projectId === state.projectId && task.orchestratorHome
  )
  return appState.sessions.filter(
    (session) =>
      session.planner && session.taskId === home?.id && live(session) && !planners.has(session.id)
  )
}

// The task whose worktree it is, while it builds or checks.
export function workingTask(
  state: OrchestratorState,
  molyTaskId: string
): OrchestratorTask | undefined {
  return state.tasks.find(
    (task) =>
      task.molyTaskId === molyTaskId &&
      (task.step === 'building' || task.step === 'checking') &&
      task.status === 'running'
  )
}

export type BuildOutcome = 'working' | 'built' | 'stuck' | 'connection' | 'not-started'

// A turn that failed on a lost connection is told apart from other failures: the task waits for the
// connection instead of being stuck. A turn that never started is still working unless its session
// failed to start and no retry follows.
export function afterBuilderTurn(
  turn: Pick<TurnEnd, 'started' | 'retrying' | 'error' | 'stopReason'>,
  agent: AgentKind
): BuildOutcome {
  if (turn.retrying) return 'working'
  if (!turn.started) return turn.error === null ? 'working' : 'not-started'
  if (turn.error === null) return turn.stopReason === 'end_turn' ? 'built' : 'stuck'
  return classifyTurnError(agent, turn.error) === 'connection' ? 'connection' : 'stuck'
}

// What the builder of a task with nothing to merge last said, short enough to read in one line; a
// builder that said nothing gets a fixed line.
export function noChangeReason(lastMessage: string): string {
  return (
    shorten(plainText(lastMessage), NO_CHANGE_REASON_MAX) || t('orchestrator.noChangeUnexplained')
  )
}

// An error as one line the author reads: its first line with words, no secret in it.
export function errorLine(error: unknown): string {
  return redactSecrets(splitLines(messageOf(error)).find((line) => line.trim() !== '') ?? '').trim()
}

// A start error's folders are the agent's install and home folders; only the file's name is kept.
export function notStartedReason(agent: AgentKind, error: unknown): string {
  const short = shorten(withoutFolders(errorLine(error)), START_ERROR_MAX)
  return t('orchestrator.notStarted', {
    agent: t(`vendor.${agent}`),
    error: short || t('orchestrator.notStartedUnexplained')
  })
}

export function scriptsOf(packageJson: string): Record<string, string> {
  let scripts: unknown
  try {
    scripts = (JSON.parse(packageJson) as { scripts?: unknown }).scripts
  } catch {
    return {}
  }
  if (typeof scripts !== 'object' || scripts === null) return {}
  return Object.fromEntries(
    Object.entries(scripts).filter(
      (entry): entry is [string, string] => typeof entry[1] === 'string' && entry[1].trim() !== ''
    )
  )
}

export function testScriptOf(packageJson: string): string | null {
  return scriptsOf(packageJson).test ?? null
}

export function hasScript(packageJson: string | null, name: string): boolean {
  const scripts = packageJson === null ? {} : scriptsOf(packageJson)
  return Object.hasOwn(scripts, name) && !scripts[name].includes(NPM_PLACEHOLDER)
}

export interface AcceptFacts {
  branch: string
  // The branch Accept merges into, and the one the project folder is on; null when detached.
  target: string
  current: string | null
  mainDirty: boolean
  // The worktree's files with changes not committed, untracked ones included.
  uncommitted: readonly string[]
  // Commits on the task's branch that the target does not have.
  ahead: number
}

// A branch that exists, has no commits its target lacks and nothing uncommitted needed no code
// change. Uncommitted work with no commits is unfinished, not empty.
export function nothingToMerge(
  f: Pick<AcceptFacts, 'uncommitted' | 'ahead'> & { tip: string }
): boolean {
  return f.tip !== '' && f.uncommitted.length === 0 && f.ahead === 0
}

// Only a merge into main needs the project folder clean and on the target; the ready-to-send branch
// and a pull request leave it alone. refused: the copy, the orchestrator's Accept or a session's bar.
export function acceptRefusal(
  f: AcceptFacts,
  landing: Landing,
  refused: 'orchestrator.acceptRefused' | 'localMerge.refused' = 'orchestrator.acceptRefused'
): string | null {
  const folder = landing === 'main' ? folderRefusal(f, f.target, refused) : null
  if (folder) return folder
  if (f.uncommitted.length > 0)
    return t(`${refused}.worktreeDirty`, { paths: pathList(f.uncommitted) })
  if (f.ahead === 0) return t(`${refused}.nothingToMerge`, { branch: f.branch, target: f.target })
  return null
}

// What the builder hears when its task's pull request cannot merge yet; Moly runs the tests and
// pushes once it stops.
export function pullFixPrompt(
  pull: Pick<TaskPull, 'number' | 'url' | 'target'>,
  fixes: readonly PullFix[]
): string {
  return tEnglish('orchestrator.agent.fixPull', {
    number: pull.number,
    url: pull.url,
    problems: pullProblems(pull, fixes)
  })
}

// For the builder of one task in a pull request sent with several, in a worktree of that pull
// request as it is on GitHub.
export function sentFixPrompt(
  pull: Pick<TaskPull, 'number' | 'url' | 'target'>,
  task: Pick<OrchestratorTask, 'title' | 'outcome'>,
  fixes: readonly PullFix[]
): string {
  return tEnglish('orchestrator.agent.fixSent', {
    number: pull.number,
    url: pull.url,
    title: task.title,
    outcome: task.outcome,
    problems: pullProblems(pull, fixes)
  })
}

function pullProblems(
  pull: Pick<TaskPull, 'number' | 'target'>,
  fixes: readonly PullFix[]
): string {
  return fixes
    .map((fix) =>
      // gh fills {owner} and {repo} in from the repository it runs in.
      tEnglish(`orchestrator.agent.pullFix.${fix}`, {
        number: pull.number,
        target: pull.target,
        owner: '{owner}',
        repo: '{repo}'
      })
    )
    .join('\n')
}
