import {
  STEADY_RUNS,
  type OrchestratorGoal,
  type OrchestratorState,
  type OrchestratorTask,
  type StallRemedy,
  type TaskTestsRan,
  type WholeSuiteReason
} from '../../shared/orchestrator/state'
import { decidedByTimer } from '../../shared/orchestrator/questions'
import { runLabel } from '../../shared/orchestrator/builders'
import type { AgentKind, Session } from '../../shared/types'
import { clockTime, resetTime } from './format'
import type { GlyphState } from './glyphs'
import { checkingLine } from './orchestrator-checks'
import { landingOf, whereWords } from '../../shared/orchestrator/landing'
import {
  awaitsNoChangeDecision,
  readyToMerge,
  waitsForAccept
} from '../../shared/orchestrator/merging'
import { byGoal, fileClash, freesDependents } from '../../shared/orchestrator/queue'
import { fileWaitWords } from '../../shared/orchestrator/files-wait'
import { goalHeadline, taskWord } from './orchestrator-rows'
import { goalName } from '../../shared/orchestrator/goal-identity'
import { plural, t } from './strings/t'
import { putAsideBy } from '../../shared/orchestrator/put-aside'

const TRACK_STEPS = ['planning', 'building', 'checking', 'ready'] as const
type TrackStep = (typeof TRACK_STEPS)[number]

interface StepLine {
  step: TrackStep
  name: string
  glyph: GlyphState
  text: string | null
}

interface TaskAgent {
  agent: AgentKind
  label: string
  started: boolean
}

const listFormat = new Intl.ListFormat('en', { type: 'conjunction' })

// A merged task has gone past every step.
export function stepIndex(task: OrchestratorTask): number {
  return task.step === 'merged' ? TRACK_STEPS.length : TRACK_STEPS.indexOf(task.step)
}

export const RECENT_HOURS = 48
const RECENT_MS = RECENT_HOURS * 60 * 60 * 1000

// What a task in Needs you waits for from the author, with the open question's or stop's text.
export type TaskAsk =
  | { kind: 'accept'; reason?: 'decided' }
  | { kind: 'no-change'; title: string; reason: string }
  | { kind: 'answer'; text: string }
  | { kind: 'stop'; text: string | null }
  | { kind: 'stuck' }
  | { kind: 'put-aside'; reason: StallRemedy }

// A goal's tasks in one section, in the section's order, lead being the first; goal is null for a
// task whose goal is gone.
export interface GoalGroup<Item> {
  goal: OrchestratorGoal | null
  lead: OrchestratorTask
  items: Item[]
}

interface AskingTask {
  task: OrchestratorTask
  ask: TaskAsk
}

interface PanelSections {
  needsYou: { plans: OrchestratorGoal[]; goals: GoalGroup<AskingTask>[] }
  working: { plans: OrchestratorGoal[]; goals: GoalGroup<OrchestratorTask>[] }
  // Tasks that reached main in the last 48 hours, the oldest first.
  done: { task: OrchestratorTask; mergedAt: string }[]
  putAside: OrchestratorTask[]
  dropped: OrchestratorGoal[]
}

function taskAsk(state: OrchestratorState, task: OrchestratorTask): TaskAsk | null {
  if (task.status === 'put-aside')
    return typeof task.putAside === 'object'
      ? { kind: 'put-aside', reason: task.putAside.reason }
      : null
  if (task.status === 'stuck') return { kind: 'stuck' }
  if (task.status === 'needs-you') {
    const question = state.questions.find(
      ({ taskId, answer }) => taskId === task.id && answer === null
    )
    if (question) return { kind: 'answer', text: question.text }
    const stop = state.stops.find(({ taskId, resolution }) => taskId === task.id && !resolution)
    return { kind: 'stop', text: stop?.text ?? null }
  }
  if (awaitsNoChangeDecision(task))
    return { kind: 'no-change', title: task.title, reason: task.noChangeFound.reason }
  if (!waitsForAccept(state, task)) return null
  return decidedByTimer(state, task.id) ? { kind: 'accept', reason: 'decided' } : { kind: 'accept' }
}

// Inside Working: the tasks at work, then those waiting for a reset or the connection, then the rest.
function workRank({ status }: OrchestratorTask): number {
  if (status === 'running') return 0
  return status === 'waits-until' || status === 'waits-connection' ? 1 : 2
}

// Goals come in the order their first task does.
function groupByGoal<Item>(
  state: OrchestratorState,
  items: Item[],
  taskOf: (item: Item) => OrchestratorTask
): GoalGroup<Item>[] {
  return [...Map.groupBy(items, (item) => taskOf(item).goalId)].map(([goalId, grouped]) => ({
    goal: state.goals.find(({ id }) => id === goalId) ?? null,
    lead: taskOf(grouped[0]),
    items: grouped
  }))
}

// A task leaves Recently done 48 hours after it reached main; one merged before Moly kept that time
// is not shown.
export function panelSections(state: OrchestratorState, now: Date): PanelSections {
  const asking: AskingTask[] = []
  const atWork: OrchestratorTask[] = []
  const sections: PanelSections = {
    needsYou: { plans: [], goals: [] },
    working: { plans: [], goals: [] },
    done: [],
    putAside: [],
    dropped: []
  }
  for (const goal of state.goals) {
    const { plan } = goal
    if (goal.dropped) sections.dropped.push(goal)
    else if (plan.state === 'proposed' || plan.state === 'failed')
      sections.needsYou.plans.push(goal)
    else if (plan.state !== 'planned') sections.working.plans.push(goal)
  }
  for (const task of state.tasks.toSorted(byGoal(state))) {
    const ask = taskAsk(state, task)
    const { mergedAt } = task
    if (task.step === 'merged') {
      if (mergedAt && now.getTime() - Date.parse(mergedAt) < RECENT_MS)
        sections.done.push({ task, mergedAt })
    } else if (ask) asking.push({ task, ask })
    else if (task.status === 'put-aside') sections.putAside.push(task)
    else atWork.push(task)
  }
  atWork.sort((a, b) => workRank(a) - workRank(b))
  sections.done.sort((a, b) => Date.parse(a.mergedAt) - Date.parse(b.mergedAt))
  sections.needsYou.goals = groupByGoal(state, asking, ({ task }) => task)
  sections.working.goals = groupByGoal(state, atWork, (task) => task)
  return sections
}

export function goalFoldsIntoTask(state: OrchestratorState, goal: OrchestratorGoal): boolean {
  const tasks = state.tasks.filter((task) => task.goalId === goal.id)
  return tasks.length === 1 && tasks[0].title === goalHeadline(goal).headline
}

export type GoalBar = 'done' | 'running' | 'pending'

// A goal's tasks as bars, finished first, then those at work; and where it is now in words. A goal
// shown in two sections tells the same progress in both: it counts every task of the goal. lead is
// the first task the section lists, which speaks for the goal when none of its tasks runs.
export function goalProgress(
  state: OrchestratorState,
  goalId: string,
  lead: OrchestratorTask
): { bars: GoalBar[]; where: string } {
  const tasks = state.tasks.filter((task) => task.goalId === goalId)
  const done = tasks.filter(({ step }) => step === 'merged').length
  const running = tasks.filter(
    (task): task is OrchestratorTask & { step: TrackStep } =>
      task.status === 'running' && task.step !== 'merged'
  )
  const doing = [...Map.groupBy(running, ({ step }) => step)].map(([step, at]) =>
    t(`orchestrator.goal.doing.${step}`, { count: at.length })
  )
  const now =
    doing.length > 0 ? listFormat.format(doing) : t(`orchestrator.goal.now.${taskWord(lead)[0]}`)
  const bars = tasks.map((_, index): GoalBar =>
    index < done ? 'done' : index < done + running.length ? 'running' : 'pending'
  )
  return { bars, where: t('orchestrator.goal.where', { done, total: tasks.length, now }) }
}

export function taskKey(state: OrchestratorState, task: OrchestratorTask): string | null {
  const goal = state.goals.find(({ id }) => id === task.goalId)
  return goal ? goalName(goal).key : null
}

// A task waiting for Accept is never held.
function heldBy(
  task: OrchestratorTask,
  state: OrchestratorState,
  now: Date
): OrchestratorTask | null {
  const { held } = readyToMerge(state, now.toISOString())
  return held?.tasks.some(({ id }) => id === task.id) ? held.holder : null
}

// What a task in Working is doing now; the task that merges next says so only while others wait.
export function workLine(task: OrchestratorTask, state: OrchestratorState, now: Date): string {
  const { held } = readyToMerge(state, now.toISOString())
  if (held?.tasks.some(({ id }) => id === task.id))
    return t('orchestrator.now.waitsForMerge', { title: held.holder.title })
  const doing = doingLine(task)
  if (held?.holder.id !== task.id || held.tasks.length === 0) return doing
  return task.step === 'ready' && task.status === 'idle'
    ? t('orchestrator.now.mergesNext')
    : t('orchestrator.now.mergesNextAfter', { doing })
}

function doingLine(task: OrchestratorTask): string {
  switch (task.status) {
    case 'waits-until':
      return task.waitsUntil
        ? t('orchestrator.now.waitsUntil', { time: clockTime(task.waitsUntil) })
        : t('orchestrator.word.waits')
    case 'waits-connection':
      return t('orchestrator.now.waitsConnection')
    default:
      return task.step === 'ready'
        ? t('orchestrator.now.mergesOnItsOwn')
        : (checkingLine(task) ?? t(`orchestrator.word.${taskWord(task)[0]}`))
  }
}

// What a task in Needs you asks of the author; a stuck task says it on its own card.
export function needLine(ask: Exclude<TaskAsk, { kind: 'stuck' }>): string {
  if (ask.kind === 'put-aside')
    return t('orchestrator.aside.moly', { reason: t(`orchestrator.stall.reason.${ask.reason}`) })
  if (ask.kind === 'no-change')
    return t('orchestrator.noChange.line', { title: ask.title, reason: ask.reason })
  if (ask.kind === 'accept')
    return t(
      ask.reason === 'decided' ? 'orchestrator.question.decidedLine' : 'orchestrator.now.accept'
    )
  if (ask.kind === 'answer') return t('orchestrator.now.asks', { text: ask.text })
  return ask.text === null
    ? t('orchestrator.word.needsYou')
    : t('orchestrator.now.stopped', { text: ask.text })
}

// Who merged a done task and when, and when it leaves Recently done.
export function doneLine(
  task: OrchestratorTask,
  at: string,
  now: Date
): { by: string; when: string } {
  const record = task.merge ?? task.pull
  return {
    by: record ? t(`orchestrator.mergedBy.${record.by}`) : t('orchestrator.word.merged'),
    when: t('orchestrator.now.doneAt', {
      at: resetTime(at, now),
      leaves: resetTime(new Date(Date.parse(at) + RECENT_MS).toISOString(), now)
    })
  }
}

export function asideLine(task: OrchestratorTask, now: Date): string {
  const who = t(`orchestrator.aside.by.${putAsideBy(task.putAside ?? 'author')}`)
  if (!task.putAsideAt) return who
  const minutes = Math.max(0, Math.floor((now.getTime() - Date.parse(task.putAsideAt)) / 60_000))
  const when =
    minutes < 1
      ? t('orchestrator.aside.justNow')
      : minutes < 60
        ? plural('orchestrator.aside.minutesAgo', minutes)
        : minutes < 1440
          ? plural('orchestrator.aside.hoursAgo', Math.floor(minutes / 60))
          : plural('orchestrator.aside.daysAgo', Math.floor(minutes / 1440))
  return t('orchestrator.aside.at', { who, when })
}

// The current step says what it is doing, never its own name again.
export function taskSteps(task: OrchestratorTask): StepLine[] {
  const now = stepIndex(task)
  const [word, glyph] = taskWord(task)
  const doing = checkingLine(task) ?? t(`orchestrator.word.${word}`)
  return TRACK_STEPS.map((step, index) => {
    const name = t(`orchestrator.word.${step}`)
    return {
      step,
      name,
      ...(index < now
        ? { glyph: 'done', text: t('orchestrator.task.done') }
        : index === now
          ? { glyph, text: doing === name ? null : doing }
          : { glyph: 'idle', text: null })
    }
  })
}

// github: whether the project sends its work to GitHub; null until that is known, so a wait for
// other tasks does not yet say where they go.
export function waitsFor(
  task: OrchestratorTask,
  state: OrchestratorState,
  github: boolean | null,
  now: Date
): string {
  switch (task.status) {
    case 'needs-you':
      return t('orchestrator.task.waits.answer')
    case 'stuck':
      return t('orchestrator.task.waits.decision')
    case 'put-aside':
      return t('orchestrator.task.waits.putAside')
    case 'waits-connection':
      return t('orchestrator.task.waits.connection')
    case 'waits-until':
      return task.waitsUntil
        ? t('orchestrator.task.waits.until', { time: clockTime(task.waitsUntil) })
        : t('orchestrator.task.waits.nothing')
    case 'queued': {
      const before = state.tasks.filter(
        (one) => task.dependsOn.includes(one.id) && !freesDependents(one)
      )
      if (before.length > 0)
        return waitsAfter(listFormat.format(before.map(({ title }) => title)), state, github)
      const clash = fileClash(state, task)
      if (clash) return t('orchestrator.task.waits.sameFiles', fileWaitWords(clash))
      if (state.settings.tasksAtOnce === 'auto') return t('orchestrator.task.waits.slotAuto')
      return state.settings.tasksAtOnce === null
        ? t('orchestrator.task.waits.slotUnlimited')
        : t('orchestrator.task.waits.slot', { count: state.settings.tasksAtOnce })
    }
    default: {
      if (awaitsNoChangeDecision(task)) return t('orchestrator.task.waits.noChange')
      if (waitsForAccept(state, task)) return t('orchestrator.task.waits.accept')
      const holder = heldBy(task, state, now)
      return holder
        ? t('orchestrator.task.waits.merge', { title: holder.title })
        : t('orchestrator.task.waits.nothing')
    }
  }
}

// The builder session's model and effort, as its model picker names them; before the session
// reports its model, the whole run it was routed to, so a live effort never pairs with a routed
// model, or its agent's name when a limit moved it elsewhere.
// A builder never launched is not started; one whose session was closed after it ran is.
export function taskAgent(
  task: OrchestratorTask,
  builderSessionId: string | undefined,
  builder: Session | undefined
): TaskAgent {
  const started = builderSessionId !== undefined || task.step === 'merged'
  if (!builder) return { agent: task.builder.agent, label: runLabel(task.builder), started }
  const routed = builder.agent === task.builder.agent ? task.builder : null
  return {
    agent: builder.agent,
    label: runLabel({
      agent: builder.agent,
      model: builder.modelName ?? routed?.model ?? null,
      effort: builder.modelName === null ? (routed?.effort ?? null) : builder.effortName
    }),
    started
  }
}

function waitsAfter(titles: string, state: OrchestratorState, github: boolean | null): string {
  if (github === null) return t('orchestrator.task.waits.afterFirst', { titles })
  const { sendEachTask } = state.settings
  return t('orchestrator.task.waits.after', {
    titles,
    where: whereWords(landingOf({ github, sendEachTask }))
  })
}

function wholeSuiteText(reason: WholeSuiteReason | undefined): string {
  return reason?.kind === 'shared-file'
    ? t('orchestrator.task.ran.allSharedFile', { file: reason.file })
    : t('orchestrator.task.ran.allSetting')
}

export function testsRanText({ typecheck, tests, reason, rerun, passed }: TaskTestsRan): string {
  return [
    typecheck ? t('orchestrator.task.ran.typecheck') : null,
    tests === 'related' ? t('orchestrator.task.ran.related') : null,
    tests === 'all' ? wholeSuiteText(reason) : null,
    rerun === 'failed' ? t('orchestrator.task.ran.rerunFailed') : null,
    rerun === 'steady' ? t('orchestrator.task.ran.rerunSteady', { count: STEADY_RUNS }) : null,
    t(passed ? 'orchestrator.task.ran.passed' : 'orchestrator.task.ran.failed')
  ]
    .filter((part) => part !== null)
    .join(' · ')
}
