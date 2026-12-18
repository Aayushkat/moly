import { waitsForAccept } from '../../shared/orchestrator/merging'
import { onHoldGoalIds } from '../../shared/orchestrator/hold'
import type {
  OrchestratorEvent,
  OrchestratorGoal,
  OrchestratorQuestion,
  OrchestratorState,
  OrchestratorStop,
  OrchestratorTask,
  StallRemedy
} from '../../shared/orchestrator/state'
import type { AgentKind, AppState } from '../../shared/types'
import type { SpaceTagData } from './board-model'
import { decidedByTimer } from '../../shared/orchestrator/questions'
import { awaitsNoChangeDecision } from '../../shared/orchestrator/merging'
import { checkingLine } from './orchestrator-checks'
import { clockTime } from './format'
import { taskAgent } from './orchestrator-task-view'
import { t } from './strings/t'

// The session building a task, which its rows and cards open.
export interface LedBuilder {
  sessionId: string
  agent: AgentKind
  label: string
}

interface LedPlace {
  projectId: string
  project: string
  space: SpaceTagData
}

export type LedNeed = LedPlace & { key: string; since: string } & (
    | {
        kind: 'question'
        question: OrchestratorQuestion
        task: OrchestratorTask
        builder: LedBuilder | null
      }
    | { kind: 'stop'; stop: OrchestratorStop; title: string; waiting: number }
    | { kind: 'plan'; goal: OrchestratorGoal; tasks: number }
    | { kind: 'stuck'; task: OrchestratorTask }
    | { kind: 'decided'; task: OrchestratorTask }
    | { kind: 'no-change'; task: OrchestratorTask; reason: string }
    | { kind: 'put-aside'; task: OrchestratorTask; reason: StallRemedy }
  )

export interface LedRow {
  taskId: string
  title: string
  builder: LedBuilder | null
  glyph: 'running' | 'waiting' | 'paused'
  line: string
  // Why it waits, said only in Moly's own UI.
  reason: string | null
}

export interface LedGroup extends LedPlace {
  title: string
  rows: LedRow[]
}

export interface LedWork {
  needs: LedNeed[]
  groups: LedGroup[]
  // Builders whose question an orchestrator holds, so its card replaces theirs.
  asking: Set<string>
}

const NEED_ORDER: Record<LedNeed['kind'], number> = {
  question: 0,
  stop: 1,
  plan: 2,
  stuck: 3,
  'put-aside': 4,
  decided: 5,
  'no-change': 6
}

function aboutTask(event: OrchestratorEvent, taskId: string): boolean {
  return 'taskId' in event && event.taskId === taskId
}

function aboutGoal(event: OrchestratorEvent, goalId: string): boolean {
  return 'goalId' in event && event.goalId === goalId
}

function ledBuilder(state: AppState, task: OrchestratorTask): LedBuilder | null {
  const molyTask = state.tasks.find(({ id }) => id === task.molyTaskId)
  const session = state.sessions.find(({ id }) => id === molyTask?.builderSessionId)
  if (!session) return null
  const { agent, label } = taskAgent(task, session.id, session)
  return { sessionId: session.id, agent, label }
}

// The orchestrator's unanswered questions, each with its task and the session building it.
export function openQuestions(
  state: AppState,
  orchestrator: OrchestratorState
): { question: OrchestratorQuestion; task: OrchestratorTask; builder: LedBuilder | null }[] {
  return orchestrator.questions.flatMap((question) => {
    const task = orchestrator.tasks.find(({ id }) => id === question.taskId)
    return !question.answer && task ? [{ question, task, builder: ledBuilder(state, task) }] : []
  })
}

// How many tasks the given open stops hold; a task with two open stops counts once.
export function tasksAtStops(open: readonly OrchestratorStop[]): number {
  return new Set(open.map(({ taskId }) => taskId)).size
}

// What every orchestrator puts on the Board: what waits for the author, and one group of rows for
// the tasks at work in each project. A goal on hold shows nothing until it is resumed.
export function ledWork(
  state: AppState,
  orchestrators: Record<string, OrchestratorState>
): LedWork {
  const work: LedWork = { needs: [], groups: [], asking: new Set() }
  for (const project of state.projects) {
    const orchestrator = orchestrators[project.id]
    const owner = state.spaces.find(({ id }) => id === project.spaceId)
    if (!orchestrator || !owner) continue
    const place: LedPlace = {
      projectId: project.id,
      project: project.name,
      space: { id: owner.id, name: owner.name, color: owner.color, icon: owner.icon }
    }
    const held = onHoldGoalIds(orchestrator)
    const tasks = orchestrator.tasks.filter(({ goalId }) => !held.has(goalId))
    const shown = new Set(tasks.map(({ id }) => id))
    const { log } = orchestrator
    const lastAbout = (about: (event: OrchestratorEvent) => boolean): string =>
      log.findLast(about)?.at ?? ''
    for (const { question, task, builder } of openQuestions(state, { ...orchestrator, tasks })) {
      if (builder) work.asking.add(builder.sessionId)
      work.needs.push({
        ...place,
        kind: 'question',
        key: `question/${question.id}`,
        since: question.askedAt,
        question,
        task,
        builder
      })
    }
    const openStops = orchestrator.stops.filter(
      ({ resolution, taskId }) => !resolution && shown.has(taskId)
    )
    const waiting = tasksAtStops(openStops)
    for (const stop of openStops)
      work.needs.push({
        ...place,
        kind: 'stop',
        key: `stop/${stop.id}`,
        since: stop.raisedAt,
        stop,
        title: tasks.find(({ id }) => id === stop.taskId)?.title ?? '',
        waiting
      })
    for (const goal of orchestrator.goals)
      if (goal.plan.state === 'proposed' && !held.has(goal.id))
        work.needs.push({
          ...place,
          kind: 'plan',
          key: `plan/${goal.id}`,
          since: lastAbout((event) => aboutGoal(event, goal.id)),
          goal,
          tasks: goal.plan.tasks.filter(({ dropped }) => !dropped).length
        })
    for (const task of tasks)
      if (task.status === 'stuck')
        work.needs.push({
          ...place,
          kind: 'stuck',
          key: `stuck/${task.id}`,
          since: lastAbout((event) => aboutTask(event, task.id)),
          task
        })
    for (const task of tasks)
      if (task.status === 'put-aside' && typeof task.putAside === 'object')
        work.needs.push({
          ...place,
          kind: 'put-aside',
          key: `put-aside/${task.id}`,
          since: lastAbout((event) => event.type === 'task-put-aside' && event.taskId === task.id),
          task,
          reason: task.putAside.reason
        })
    for (const task of tasks)
      if (awaitsNoChangeDecision(task))
        work.needs.push({
          ...place,
          kind: 'no-change',
          key: `no-change/${task.id}`,
          since: task.noChangeFound.at,
          task,
          reason: task.noChangeFound.reason
        })
      else if (
        task.step === 'ready' &&
        task.status === 'idle' &&
        waitsForAccept(orchestrator, task) &&
        decidedByTimer(orchestrator, task.id)
      )
        work.needs.push({
          ...place,
          kind: 'decided',
          key: `decided/${task.id}`,
          since: lastAbout((event) => aboutTask(event, task.id)),
          task
        })
    const rows = tasks.flatMap((task) => {
      const row = ledRow(state, task)
      return row ? [row] : []
    })
    if (rows.length > 0)
      work.groups.push({
        ...place,
        title: t('orchestrator.board.group', { project: project.name }),
        rows
      })
  }
  work.needs.sort(
    (a, b) => NEED_ORDER[a.kind] - NEED_ORDER[b.kind] || a.since.localeCompare(b.since)
  )
  return work
}

// A task at work, or one that waits for the author or for a time.
function ledRow(state: AppState, task: OrchestratorTask): LedRow | null {
  if (task.step !== 'building' && task.step !== 'checking') return null
  const builder = ledBuilder(state, task)
  const session = state.sessions.find(({ id }) => id === builder?.sessionId)
  if (
    task.status === 'waits-connection' ||
    (task.status === 'running' && session?.waitingForConnection)
  )
    return {
      taskId: task.id,
      title: task.title,
      builder,
      glyph: 'paused',
      line: t('orchestrator.connectionLine'),
      reason: null
    }
  if (task.status === 'needs-you')
    return {
      taskId: task.id,
      title: task.title,
      builder,
      glyph: 'waiting',
      line: t('orchestrator.word.needsYou'),
      reason: null
    }
  if (task.status === 'waits-until' && task.waitsUntil)
    return {
      taskId: task.id,
      title: task.title,
      builder,
      glyph: 'paused',
      line: t('orchestrator.waitsLine', { time: clockTime(task.waitsUntil) }),
      reason: session?.limitHit
        ? t('orchestrator.waitsReason', { agent: t(`vendor.${session.agent}`) })
        : null
    }
  if (task.status !== 'running') return null
  return {
    taskId: task.id,
    title: task.title,
    builder,
    glyph: 'running',
    line: checkingLine(task) ?? t(`orchestrator.word.${task.step}`),
    reason: null
  }
}

export function ledRunning(groups: readonly LedGroup[]): number {
  return groups.reduce(
    (count, { rows }) => count + rows.filter(({ glyph }) => glyph === 'running').length,
    0
  )
}
