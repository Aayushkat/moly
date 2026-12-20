import { CommandRefusal } from '../../shared/localized-error'
import { runLabel, type Run } from '../../shared/orchestrator/builders'
import {
  type OrchestratorEvent,
  type OrchestratorGoal,
  type OrchestratorSettings,
  type OrchestratorState,
  type OrchestratorTask,
  type ProposedTask,
  type SentGroup
} from '../../shared/orchestrator/state'
import { byId } from '../../shared/by-id'
import type { MacLimit } from '../../shared/task-limit'
import { finishedAt, landedAt, whereWords } from '../../shared/orchestrator/landing'
import {
  authorWaits,
  authorWaitText,
  stuckReason,
  type AuthorWait
} from '../../shared/orchestrator/author-waits'
import { acceptReason, mergesOnItsOwn } from '../../shared/orchestrator/merging'
import { mergeQueuePlace, testedTogetherWith } from '../../shared/orchestrator/merge-queue'
import { MAX_FAILED_ROUNDS } from '../../shared/orchestrator/checking'
import { followed } from '../../shared/orchestrator/sent-pulls'
import { heldGoalIds, waitsForSlot } from '../../shared/orchestrator/hold'
import { mayStart, unfinishedDependencies } from '../../shared/orchestrator/queue'
import { shorten } from '../../shared/latest-sentence'
import { messageTimeLabel } from '../../renderer/src/format'
import { tEnglish } from '../../renderer/src/strings/t'
import type { LiveTestRun } from '../../shared/orchestrator/test-progress'
import { testsStatus, type TestsStatus } from './tests-status'

const GOAL_TEXT_MAX = 300
const NEXT_GOALS = 3
export const STATUS_MAX_CHARS = 32_000

// The run that builds the task, in place of the one the plan gave when the space lacks its agent.
export type Builds = (task: Pick<OrchestratorTask, 'builder' | 'complexity'>) => Run

const HISTORY = {
  planned: 'orchestrator.agent.history.planned',
  started: 'orchestrator.agent.history.started',
  checking: 'orchestrator.agent.history.checking',
  ready: 'orchestrator.agent.history.ready',
  'task-resumed': 'orchestrator.agent.history.resumed',
  'task-stuck': 'orchestrator.agent.history.stuck',
  'task-found-merged': 'orchestrator.agent.history.foundMerged',
  'task-found-builder-stopped': 'orchestrator.agent.history.builderStopped',
  'task-found-tests-stopped': 'orchestrator.agent.history.testsStopped',
  'task-found-checks-stopped': 'orchestrator.agent.history.checksStopped',
  'task-round-failed': 'orchestrator.agent.history.roundFailed',
  'task-retried': 'orchestrator.agent.history.retried',
  approved: 'orchestrator.agent.history.approved',
  declined: 'orchestrator.agent.history.declined'
} as const

export interface TaskSummary {
  id: string
  title: string
  step: OrchestratorTask['step']
  state: string
  complexity: number
  builder: string
  after?: string[]
  acceptWaits?: string
}

export interface ProposedSummary {
  id: string
  title: string
  outcome: string
  complexity: number
  builder: string
  after?: string[]
  dropped?: true
}

export interface GoalSummary {
  id: string
  text: string
  ticket?: string
  urgent: boolean
  plan: string
  tasks: TaskSummary[]
  proposed?: ProposedSummary[]
  // Held goals come after the queue and hold no place in it.
  held?: true
  heldSince?: string
}

export interface OrchestratorStatus {
  autopilot: {
    level: OrchestratorSettings['autopilot']
    mergesOnItsOwn: boolean
    // null: Unlimited.
    tasksAtOnce: MacLimit
  }
  goals: GoalSummary[]
  omitted?: string
  finished: { total: number; dropped: number; recent: { id: string; text: string }[] }
  waitingForTheAuthor: AuthorWait[]
  // Opened with ready-to-send tasks and not merged yet.
  pullRequests: { number: number; url: string; tasks: string[]; state: string }[]
  tests: TestsStatus
}

export interface TaskExplained {
  id: string
  title: string
  step: OrchestratorTask['step']
  state: string
  outcome: string
  approach: string
  risks: string[]
  complexity: number
  builder: string
  goal: { id: string; text: string; ticket?: string }
  plan: { place: number; of: number; after: { id: string; title: string; state: string }[] }
  branch: string | null
  checks: { beforeThePlan: string | null; afterTheTask: string | null }
  questions: { text: string; options: string[]; answer: string | null; answeredBy?: string }[]
  stops: { reason: string; text: string; approved: boolean | null }[]
  history: { at: string; what: string }[]
}

export function findTask(state: OrchestratorState, id: string): OrchestratorTask {
  const task = state.tasks.find((candidate) => candidate.id === id)
  if (!task) throw new CommandRefusal(tEnglish('orchestrator.agent.refused.unknownTask', { id }))
  return task
}

function readyState(state: OrchestratorState, task: OrchestratorTask): string {
  const reason = acceptReason(state, task)
  if (reason) return tEnglish('orchestrator.agent.state.ready', { reason: authorWaitText(reason) })
  const mates = testedTogetherWith(state, task)
  if (mates !== null)
    return tEnglish(
      `orchestrator.agent.state.readyTestedTogether.${mates === 1 ? 'one' : 'many'}`,
      { count: mates }
    )
  const place = mergeQueuePlace(state, task)
  if (place !== null) return tEnglish('orchestrator.agent.state.readyInQueue', { place })
  const before = unfinishedDependencies(state, task)
  return before.length > 0
    ? tEnglish('orchestrator.agent.state.readyAfter', {
        titles: new Intl.ListFormat('en').format(before.map(({ title }) => title))
      })
    : tEnglish('orchestrator.agent.state.readyOutsideQueue')
}

// A wait for a reset shows only the time the task carries on.
export function taskState(state: OrchestratorState, task: OrchestratorTask, now: Date): string {
  if (task.step === 'merged') return whereWords(finishedAt(task), tEnglish)
  switch (task.status) {
    case 'waits-until':
      return tEnglish('orchestrator.agent.state.waits', { time: timeLabel(task.waitsUntil, now) })
    case 'waits-connection':
      return tEnglish('orchestrator.agent.state.connection')
    case 'needs-you':
      return tEnglish('orchestrator.agent.state.needsYou')
    case 'put-aside':
      if (typeof task.putAside === 'object')
        return tEnglish('orchestrator.agent.state.putAsideStalled', {
          reason: tEnglish(`orchestrator.stall.reason.${task.putAside.reason}`)
        })
      return tEnglish(
        task.putAside === 'merge-undone'
          ? 'orchestrator.agent.state.putAsideUndone'
          : task.putAside === 'held'
            ? 'orchestrator.agent.state.putAsideHeld'
            : 'orchestrator.agent.state.putAside',
        { step: tEnglish(`orchestrator.agent.state.step.${task.step}`) }
      )
    case 'queued':
      return tEnglish('orchestrator.agent.state.queued')
    case 'stuck': {
      const reason = stuckReason(task)
      return reason
        ? tEnglish('orchestrator.agent.state.stuckBecause', { reason })
        : tEnglish('orchestrator.agent.state.stuck')
    }
    case 'idle':
      if (task.step !== 'ready') return tEnglish('orchestrator.agent.state.idle')
      return readyState(state, task)
    case 'running':
      return tEnglish(
        `orchestrator.agent.state.${task.step === 'checking' ? 'checking' : 'building'}`
      )
  }
}

export function taskSummary(
  state: OrchestratorState,
  task: OrchestratorTask,
  now: Date,
  builds: Builds
): TaskSummary {
  const { id, title, step, complexity } = task
  return {
    id,
    title,
    step,
    state: taskState(state, task, now),
    complexity,
    builder: runLabel(builds(task), tEnglish),
    ...(task.dependsOn.length > 0 ? { after: task.dependsOn } : {}),
    ...(task.acceptAskedAt ? { acceptWaits: tEnglish('orchestrator.agent.acceptWaits') } : {})
  }
}

function proposedSummary(task: ProposedTask, builds: Builds): ProposedSummary {
  const { id, title, outcome, complexity } = task
  return {
    id,
    title,
    outcome,
    complexity,
    builder: runLabel(builds(task), tEnglish),
    ...(task.dependsOn.length > 0 ? { after: task.dependsOn } : {}),
    ...(task.dropped ? { dropped: true as const } : {})
  }
}

export function finishedSummary(
  goals: OrchestratorGoal[],
  now: Date
): OrchestratorStatus['finished'] {
  const finished = goals.filter((goal) => goal.finishedAt && !goal.dropped)
  const cutoff = now.getTime() - 48 * 60 * 60 * 1000
  return {
    total: finished.length,
    dropped: goals.filter((goal) => goal.dropped).length,
    recent: finished
      .filter((goal) => {
        const time = Date.parse(goal.finishedAt ?? '')
        return time >= cutoff && time <= now.getTime()
      })
      .map((goal) => ({ id: goal.id, text: shorten(goal.text, GOAL_TEXT_MAX) }))
  }
}

// fullRun: the live progress of the project's full run, absent when none is on the board.
export function orchestratorStatus(
  state: OrchestratorState,
  now: Date,
  builds: Builds,
  fullRun?: LiveTestRun
): OrchestratorStatus {
  const { autopilot, tasksAtOnce } = state.settings
  const goals = liveGoals(state)
  const summary = (goal: OrchestratorGoal): GoalSummary => ({
    ...goalDetail(state, goal.id, now, builds),
    text: shorten(goal.text, GOAL_TEXT_MAX)
  })
  return capStatus({
    autopilot: { level: autopilot, mergesOnItsOwn: mergesOnItsOwn(state.settings), tasksAtOnce },
    goals: goals.map(summary),
    finished: finishedSummary(state.goals, now),
    waitingForTheAuthor: authorWaits(state),
    pullRequests: state.sent
      .filter(({ merged }) => !merged)
      .map((group) => ({
        number: group.number,
        url: group.url,
        tasks: group.taskIds,
        state: sentState(state, group)
      })),
    tests: testsStatus(state, fullRun, now)
  })
}

// The goals still to do: the queue, urgent first and then in the stored order, then the held goals.
function liveGoals(state: OrchestratorState): OrchestratorGoal[] {
  return state.goals
    .filter((goal) => !goal.finishedAt && !goal.dropped)
    .sort(
      (a, b) =>
        Number(a.heldAt !== undefined) - Number(b.heldAt !== undefined) ||
        Number(b.urgent) - Number(a.urgent)
    )
}

export function goalLine(state: OrchestratorState, goalId: string): { id: string; text: string } {
  const { id, text } = byId(state.goals, goalId, 'goal')
  return { id, text: shorten(text, GOAL_TEXT_MAX) }
}

// What goes next, in order: the goals whose held tasks go on once a slot is free, which happens
// before any new task starts, then the goals whose queued tasks wait for a slot.
export function nextGoals(state: OrchestratorState): { id: string; text: string }[] {
  const held = heldGoalIds(state)
  const goingOn = new Set(
    state.tasks.filter((task) => waitsForSlot(task, held)).map(({ goalId }) => goalId)
  )
  const waiting = new Set(
    state.tasks.filter((task) => mayStart(task, held)).map(({ goalId }) => goalId)
  )
  const goals = liveGoals(state)
  return [
    ...goals.filter(({ id }) => goingOn.has(id)),
    ...goals.filter(({ id }) => !goingOn.has(id) && waiting.has(id))
  ]
    .slice(0, NEXT_GOALS)
    .map(({ id }) => goalLine(state, id))
}

function capStatus(status: OrchestratorStatus): OrchestratorStatus {
  const result = {
    ...status,
    goals: [...status.goals],
    finished: { ...status.finished, recent: [...status.finished.recent] }
  }
  let omitted = 0
  while (JSON.stringify(result).length > STATUS_MAX_CHARS) {
    if (result.goals.length > 0) result.goals.pop()
    else if (result.finished.recent.length > 0) result.finished.recent.pop()
    else break
    omitted++
    result.omitted = tEnglish('orchestrator.agent.statusOmitted', { count: omitted })
  }
  return result
}

export function goalDetail(
  state: OrchestratorState,
  id: string,
  now: Date,
  builds: Builds
): GoalSummary {
  const goal = state.goals.find((goal) => goal.id === id)
  if (!goal) throw new CommandRefusal(tEnglish('orchestrator.agent.refused.unknownGoal', { id }))
  return {
    ...goalView(goal),
    urgent: goal.urgent,
    ...(goal.heldAt !== undefined
      ? { held: true as const, heldSince: timeLabel(goal.heldAt, now) }
      : {}),
    plan: tEnglish(`orchestrator.agent.plan.${goal.plan.state}`),
    tasks: state.tasks
      .filter(({ goalId }) => goalId === id)
      .map((task) => taskSummary(state, task, now, builds)),
    ...(goal.plan.state === 'proposed'
      ? { proposed: goal.plan.tasks.map((task) => proposedSummary(task, builds)) }
      : {})
  }
}

function sentState(state: OrchestratorState, group: SentGroup): string {
  const { fix, stop, passed } = group
  if (!followed(group)) return tEnglish('orchestrator.agent.sent.notFollowed')
  if (fix)
    return tEnglish('orchestrator.agent.sent.fixing', {
      task: fix.taskId,
      title: findTask(state, fix.taskId).title
    })
  if (stop)
    return tEnglish(`orchestrator.agent.sent.stopped.${stop.reason}`, {
      detail: stop.detail ?? '',
      rounds: MAX_FAILED_ROUNDS
    })
  return tEnglish(`orchestrator.agent.sent.${passed ? 'passed' : 'checking'}`)
}

export function explainTask(
  state: OrchestratorState,
  taskId: string,
  branch: string | null,
  now: Date,
  builds: Builds
): TaskExplained {
  const task = findTask(state, taskId)
  const siblings = state.tasks.filter(({ goalId }) => goalId === task.goalId)
  return {
    id: task.id,
    title: task.title,
    step: task.step,
    state: taskState(state, task, now),
    outcome: task.outcome,
    approach: task.approach,
    risks: task.risks,
    complexity: task.complexity,
    builder: runLabel(builds(task), tEnglish),
    goal: goalView(byId(state.goals, task.goalId, 'goal')),
    plan: {
      place: siblings.indexOf(task) + 1,
      of: siblings.length,
      after: task.dependsOn.map((id) => {
        const before = findTask(state, id)
        return { id, title: before.title, state: taskState(state, before, now) }
      })
    },
    branch,
    checks: { beforeThePlan: state.settings.planChecks, afterTheTask: state.settings.taskChecks },
    questions: state.questions
      .filter((question) => question.taskId === taskId)
      .map(({ text, options, answer }) => ({
        text,
        options,
        answer: answer?.text ?? null,
        ...(answer ? { answeredBy: answer.by } : {})
      })),
    stops: state.stops
      .filter((stop) => stop.taskId === taskId)
      .map(({ reason, text, resolution }) => ({
        reason,
        text,
        approved: resolution?.approved ?? null
      })),
    history: state.log.flatMap((event) => {
      const what = historyLine(state, taskId, event, now)
      return what === null ? [] : [{ at: timeLabel(event.at, now), what }]
    })
  }
}

function historyLine(
  state: OrchestratorState,
  taskId: string,
  event: OrchestratorEvent,
  now: Date
): string | null {
  const line = (key: keyof typeof HISTORY): string => tEnglish(HISTORY[key])
  switch (event.type) {
    case 'tasks-planned':
      return event.tasks.some(({ id }) => id === taskId) ? line('planned') : null
    case 'task-started':
      return event.taskId === taskId ? line('started') : null
    case 'task-step-reached':
      if (event.taskId !== taskId) return null
      if (event.step === 'merged')
        return tEnglish(`orchestrator.agent.history.merged.${finishedAt(event)}`)
      return event.untested
        ? tEnglish('orchestrator.agent.history.readyUntested')
        : line(event.step)
    case 'task-checking':
      return event.taskId === taskId
        ? tEnglish(`orchestrator.agent.history.phase.${event.phase}`)
        : null
    case 'task-pull-opened':
      return event.taskId === taskId
        ? tEnglish('orchestrator.agent.history.pullOpened', { number: event.pull.number })
        : null
    case 'task-pull-pushed':
      return event.taskId === taskId ? tEnglish('orchestrator.agent.history.pullPushed') : null
    case 'task-pull-failed':
      return event.taskId === taskId ? tEnglish('orchestrator.agent.history.pullFailed') : null
    case 'task-pull-stopped': {
      if (event.taskId !== taskId) return null
      const { title } = findTask(state, taskId)
      const { number, detail = '' } = event
      return tEnglish(`orchestrator.line.pullStopped.${event.reason}`, { title, number, detail })
    }
    case 'task-updated-from-main': {
      if (event.taskId !== taskId) return null
      const dependency = state.tasks.find(({ id }) => id === event.dependencyId)
      return tEnglish(
        `orchestrator.agent.history.${event.conflict ? 'updatedConflict' : 'updated'}.${landedAt(dependency ?? {})}`,
        { title: dependency?.title ?? '' }
      )
    }
    case 'task-waits':
      return event.taskId === taskId
        ? tEnglish('orchestrator.agent.history.waits', { time: timeLabel(event.until, now) })
        : null
    case 'task-waits-connection':
      return event.taskId === taskId ? tEnglish('orchestrator.agent.history.connection') : null
    case 'task-stuck':
      if (event.taskId !== taskId) return null
      return event.reason
        ? tEnglish('orchestrator.agent.history.stuckBecause', { reason: event.reason })
        : line(event.type)
    case 'task-resumed':
    case 'task-found-merged':
    case 'task-found-builder-stopped':
    case 'task-found-tests-stopped':
    case 'task-found-checks-stopped':
    case 'task-round-failed':
    case 'task-retried':
      return event.taskId === taskId ? line(event.type) : null
    case 'task-auto-retried':
      return event.taskId === taskId
        ? tEnglish(`orchestrator.agent.history.autoRetried.${event.cause}`)
        : null
    case 'task-stall-moved':
      return event.taskId === taskId
        ? tEnglish('orchestrator.agent.history.stallMoved', {
            minutes: event.minutes,
            action: tEnglish(`orchestrator.stall.moved.${event.action}`)
          })
        : null
    case 'task-put-aside':
      if (event.taskId !== taskId) return null
      return event.reason
        ? tEnglish('orchestrator.agent.history.putAsideStalled', {
            reason: tEnglish(`orchestrator.stall.reason.${event.reason}`)
          })
        : tEnglish('orchestrator.agent.history.putAside')
    case 'task-found-lost':
      return event.taskId === taskId
        ? tEnglish(`orchestrator.agent.history.${event.missing}Lost`)
        : null
    case 'question-asked':
      return event.question.taskId === taskId
        ? tEnglish('orchestrator.agent.history.asked', { text: event.question.text })
        : null
    case 'question-answered': {
      const question = state.questions.find(({ id }) => id === event.questionId)
      if (question?.taskId !== taskId) return null
      return tEnglish(
        `orchestrator.agent.history.${event.by === 'timeout' ? 'decided' : 'answered'}`,
        {
          answer: event.answer
        }
      )
    }
    case 'stop-raised':
      return event.stop.taskId === taskId
        ? tEnglish('orchestrator.agent.history.stopped', { text: event.stop.text })
        : null
    case 'stop-resolved': {
      const stop = state.stops.find(({ id }) => id === event.stopId)
      if (stop?.taskId !== taskId) return null
      return line(event.approved ? 'approved' : 'declined')
    }
    default:
      return null
  }
}

function goalView(goal: OrchestratorGoal): { id: string; text: string; ticket?: string } {
  return {
    id: goal.id,
    text: goal.text,
    ...(goal.source.kind === 'ticket' ? { ticket: goal.source.ticket.id } : {})
  }
}

function timeLabel(iso: string | null, now: Date): string {
  return iso === null ? '' : messageTimeLabel(iso, now, tEnglish)
}
