import { FAST_OPTION, selectById } from '../../shared/config-options'
import type { FastMode, FastModeChoice, OrchestratorTask } from '../../shared/orchestrator/state'
import { isLiveSession } from '../../shared/sessions'
import type { Session } from '../../shared/types'
import type { SessionConfigOption } from '@agentclientprotocol/sdk'
import { dayClockTime } from './format'
import type { Choice } from './orchestrator-settings-view'
import { t } from './strings/t'

export function fastModeChoice(fastMode: FastMode | null): FastModeChoice {
  if (fastMode === null) return 'off'
  return fastMode.until === null ? 'on' : 'until-reset'
}

// nextReset is where "until reset" would end if chosen now; the chosen one keeps its own end.
export function fastModeChoices(
  fastMode: FastMode | null,
  nextReset: string | null
): Choice<FastModeChoice>[] {
  const until = fastMode?.until ?? nextReset
  return [
    { value: 'off', label: t('orchestrator.fastMode.off'), line: null },
    {
      value: 'on',
      label: t('orchestrator.fastMode.on'),
      line: t('orchestrator.fastMode.onLine')
    },
    {
      value: 'until-reset',
      label: t('orchestrator.fastMode.untilReset'),
      line:
        until === null
          ? t('orchestrator.fastMode.untilResetUnknown')
          : t('orchestrator.fastMode.untilResetLine', { when: dayClockTime(until) }),
      disabled: until === null
    }
  ]
}

export function fastChipText(fastMode: FastMode | null): string {
  if (fastMode === null) return t('orchestrator.fastMode.chip')
  return fastMode.until === null
    ? t('orchestrator.fastMode.chipOn')
    : t('orchestrator.fastMode.chipUntil', { when: dayClockTime(fastMode.until) })
}

export function fastStatusText({ until }: FastMode): string {
  return until === null
    ? t('orchestrator.fastMode.status')
    : t('orchestrator.fastMode.statusUntil', { when: dayClockTime(until) })
}

// The sessions of a running task whose agents are up, between turns too.
export function agentSessionIds(sessions: readonly Session[], task: OrchestratorTask): string[] {
  if (task.status !== 'running') return []
  return sessions
    .filter(
      (session) =>
        session.taskId === task.molyTaskId &&
        (session.status === 'running' || session.status === 'idle') &&
        isLiveSession(session)
    )
    .map(({ id }) => id)
}

// From the options each session's agent offers, undefined while not heard and empty while its agent
// is not up: fast once one runs in fast mode; no-fast, while the setting is on, when none of those
// that said offers it; null until then.
export function fastMark(
  offers: readonly (SessionConfigOption[] | undefined)[],
  settingOn: boolean
): 'fast' | 'no-fast' | null {
  const fast = offers
    .filter(
      (options): options is SessionConfigOption[] => options !== undefined && options.length > 0
    )
    .map((options) => selectById(options, FAST_OPTION))
  if (fast.some((option) => option?.currentValue === 'on')) return 'fast'
  return settingOn && fast.length > 0 && fast.every((option) => option === null) ? 'no-fast' : null
}
