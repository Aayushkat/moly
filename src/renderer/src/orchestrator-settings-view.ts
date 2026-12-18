import type { HeldBy } from '../../shared/orchestrator/queue'
import {
  ASK_BEFORE,
  DEFAULT_QUIET_HOURS,
  RECHECK_AFTER_FIXES,
  RUN_ALL_TESTS,
  defaultOrchestratorSettings,
  type AskBefore,
  type OrchestratorSettings,
  type QuietHours,
  type RecheckAfterFixes,
  type RunAllTests
} from '../../shared/orchestrator/state'
import { AGENT_KINDS, type AgentChoice, type AgentKind, type SkillFlow } from '../../shared/types'
import type { SkillsPage } from './store'
import { TASK_LIMIT_NUMBERS, type MacLimit, type TaskLimit } from '../../shared/task-limit'
import { agentName } from './format'
import { plural, t } from './strings/t'

export interface Choice<T> {
  value: T
  label: string
  line: string | null
  disabled?: boolean
  warning?: boolean
}

const QUESTION_MINUTES = [60, 240]
const DEFAULTS = defaultOrchestratorSettings([])

// The line on top of the Tasks view; it opens Autopilot and checks.
export function autopilotSummary(settings: OrchestratorSettings): string {
  return [
    t(`orchestrator.summary.autopilot.${settings.autopilot}`),
    t(`orchestrator.takesWorkFrom.short.${settings.takesWorkFrom}`),
    settings.taskChecks === null
      ? t('orchestrator.checks.none')
      : t('orchestrator.checks.summary', { flow: settings.taskChecks })
  ].join(' · ')
}

// A value set some other way stays on offer, in order among the rest.
function withCurrent(values: number[], current: number): number[] {
  return values.includes(current) ? values : [...values, current].sort((a, b) => a - b)
}

// The numbers on offer, with a number set elsewhere kept in place, then Unlimited.
export function taskLimitChoices(
  current: TaskLimit | undefined,
  lines: Partial<Record<number, string>> = {},
  unlimitedLine: string | null = null
): Choice<TaskLimit>[] {
  const numbers =
    current === undefined || current === null
      ? TASK_LIMIT_NUMBERS
      : withCurrent(TASK_LIMIT_NUMBERS, current)
  return [
    ...numbers.map((value) => ({
      value,
      label: t('orchestrator.pace.atOnce', { count: value }),
      line: lines[value] ?? null
    })),
    { value: null, label: t('orchestrator.pace.unlimited'), line: unlimitedLine }
  ]
}

export function macLimitChoices(current: MacLimit): Choice<MacLimit>[] {
  return [
    { value: 'auto', label: t('orchestrator.pace.auto'), line: t('orchestrator.pace.autoLine') },
    ...taskLimitChoices(current === 'auto' ? undefined : current)
  ]
}

export function tasksAtOnceChoices(current: MacLimit): Choice<MacLimit>[] {
  return [
    { value: 'auto', label: t('orchestrator.pace.auto'), line: t('orchestrator.pace.default') },
    ...taskLimitChoices(
      current === 'auto' ? undefined : current,
      { 1: t('orchestrator.pace.oneAtOnce') },
      t('orchestrator.pace.unlimitedLine')
    )
  ]
}

function afterLabel(minutes: number): string {
  return minutes % 60 === 0
    ? plural('orchestrator.pace.afterHours', minutes / 60)
    : t('orchestrator.pace.afterMinutes', { count: minutes })
}

export function questionChoices(current: number | null): Choice<number | null>[] {
  const lines: Record<number, string> = { 60: t('orchestrator.pace.hourLine') }
  if (DEFAULTS.decideQuestionsAfterMinutes !== null)
    lines[DEFAULTS.decideQuestionsAfterMinutes] = t('orchestrator.pace.default')
  const minutes = current === null ? QUESTION_MINUTES : withCurrent(QUESTION_MINUTES, current)
  return [
    ...minutes.map((value) => ({ value, label: afterLabel(value), line: lines[value] ?? null })),
    { value: null, label: t('orchestrator.pace.never'), line: t('orchestrator.pace.neverLine') }
  ]
}

export function runAllTestsChoices(): Choice<RunAllTests>[] {
  const lines: Partial<Record<RunAllTests, string>> = {
    [DEFAULTS.runAllTests]: t('orchestrator.checks.runAllTestsDefault'),
    off: t('orchestrator.checks.runAllTestsOffLine')
  }
  return RUN_ALL_TESTS.map((value) => ({
    value,
    label: t(`orchestrator.checks.runAllTestsChoice.${value}`),
    line: lines[value] ?? null
  }))
}

export function recheckAfterFixesChoices(): Choice<RecheckAfterFixes>[] {
  return RECHECK_AFTER_FIXES.map((value) => {
    const line = t(`orchestrator.checks.recheckAfterFixesLines.${value}`)
    return {
      value,
      label: t(`orchestrator.checks.recheckAfterFixesChoice.${value}`),
      line:
        value === DEFAULTS.recheckAfterFixes ? `${t('orchestrator.pace.default')} · ${line}` : line
    }
  })
}

const QUIET_SPANS: QuietHours[] = [DEFAULT_QUIET_HOURS, { from: '23:00', to: '07:00' }]

// A menu choice is a string, so quiet hours travel as 'HH:MM-HH:MM'.
export function quietKey(span: QuietHours | null): string | null {
  return span && `${span.from}-${span.to}`
}

export function quietSpan(key: string | null): QuietHours | null {
  if (key === null) return null
  const [from, to] = key.split('-')
  return { from, to }
}

export function quietHoursChoices(current: QuietHours | null): Choice<string | null>[] {
  const known = QUIET_SPANS.some((span) => quietKey(span) === quietKey(current))
  const spans = current && !known ? [...QUIET_SPANS, current] : QUIET_SPANS
  return [
    ...spans.map((span) => ({
      value: quietKey(span),
      label: t('orchestrator.pace.quietSpan', { from: span.from, to: span.to }),
      line: quietKey(span) === quietKey(DEFAULT_QUIET_HOURS) ? t('orchestrator.pace.default') : null
    })),
    {
      value: null,
      label: t('orchestrator.pace.quietOff'),
      line: t('orchestrator.pace.quietOffLine')
    }
  ]
}

// Settings name a skill flow; one renamed or removed in Skill Manager stays chosen until changed.
export function flowChoices(
  flows: readonly SkillFlow[],
  current: string | null,
  noneLine: string
): Choice<string | null>[] {
  const choices: Choice<string | null>[] = [
    { value: null, label: t('orchestrator.checks.noFlow'), line: noneLine },
    ...flows.map(({ name, skills }) => ({ value: name, label: name, line: skills.join(' → ') }))
  ]
  if (current !== null && !flows.some(({ name }) => name === current))
    choices.push({ value: current, label: current, line: t('orchestrator.checks.gone') })
  return choices
}

// Checks naming one flow open it; two different flows, or one no longer found, open the list.
export function checksSkillsPage(
  flows: readonly SkillFlow[],
  { planChecks, taskChecks }: Pick<OrchestratorSettings, 'planChecks' | 'taskChecks'>
): SkillsPage {
  const named = new Set([planChecks, taskChecks].filter((name) => name !== null))
  const [only] = named
  const flow = named.size === 1 ? flows.find(({ name }) => name === only) : undefined
  return flow ? `flow:${flow.id}` : 'flows'
}

export function toggledAskBefore(chosen: readonly AskBefore[], reason: AskBefore): AskBefore[] {
  const on = chosen.includes(reason)
  return ASK_BEFORE.filter((entry) => (entry === reason ? !on : chosen.includes(entry)))
}

export function agentChoices(inSpace: (agent: AgentKind) => boolean): Choice<AgentKind>[] {
  return AGENT_KINDS.map((value) => {
    const offered = inSpace(value)
    return {
      value,
      label: agentName(value),
      line: offered ? null : t('orchestrator.whoBuilds.noAccountInSpace'),
      disabled: !offered
    }
  })
}

// The default first, then what the agent last offered; a value set some other way stays on offer.
export function offeredChoices(
  offered: readonly AgentChoice[],
  current: string | null,
  defaultLabel: string
): Choice<string | null>[] {
  const named =
    offered.some(({ value }) => value === current) || current === null
      ? offered
      : [...offered, { value: current, name: current }]
  return [
    { value: null, label: defaultLabel, line: null },
    ...named.map(({ value, name }) => ({ value, label: name, line: null }))
  ]
}

export function paceRunningLine(running: number, held: HeldBy | null): string {
  const count = plural('orchestrator.pace.running', running)
  return held === null
    ? count
    : t('orchestrator.pace.runningHeld', {
        running: count,
        reason: t(`orchestrator.pace.holdReason.${held}`)
      })
}
