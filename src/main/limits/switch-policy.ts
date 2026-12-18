import { isAccountFrozen } from '../../shared/account-freeze'
import { byId } from '../../shared/by-id'
import { resolveIdentity } from '../../shared/overrides'
import { remainingPct, weeklyResetAt, type AccountUsage } from '../../shared/start-accounts'
import { t } from '../../renderer/src/strings/t'
import {
  accountIdsFor,
  defaultLimitId,
  type AppState,
  type Session,
  type SwitchSettings
} from '../../shared/types'
import type { LimitService } from './limit-service'

export type SwitchDecision =
  | { kind: 'none' }
  | { kind: 'offer'; toAccountId: string }
  | { kind: 'switch'; toAccountId: string; thenContinue: boolean }

export interface SwitchInput {
  trigger: 'turn-end' | 'exhausted'
  currentId: string
  candidates: string[]
  remaining(id: string): number | null
  weeklyResetAt(id: string): number | null
  exhaustedUntil(id: string): number | null
  frozen(id: string): boolean
  needsSignIn(id: string): boolean
  settings: SwitchSettings
}

// Weekly allowance about to reset is lost if unused, so it goes first; unknown usage is a last resort.
export function switchOrder(
  ids: string[],
  usage: Pick<SwitchInput, 'remaining' | 'weeklyResetAt'>
): string[] {
  return ids
    .map((id) => ({
      id,
      unknown: Number(usage.remaining(id) === null),
      resetAt: usage.weeklyResetAt(id) ?? Number.MAX_SAFE_INTEGER
    }))
    .sort((a, b) => a.unknown - b.unknown || a.resetAt - b.resetAt)
    .map(({ id }) => id)
}

export function decideSwitch(input: SwitchInput): SwitchDecision {
  if (input.trigger === 'exhausted' && !input.settings.autoSwitchSameVendor) return { kind: 'none' }
  if (
    input.trigger === 'turn-end' &&
    (input.remaining(input.currentId) ?? Infinity) > input.settings.thresholdPct
  )
    return { kind: 'none' }

  const usable = input.candidates.filter(
    (id) =>
      id !== input.currentId &&
      input.exhaustedUntil(id) === null &&
      !input.frozen(id) &&
      !input.needsSignIn(id) &&
      (input.remaining(id) ?? Infinity) > input.settings.thresholdPct
  )
  const [toAccountId] = switchOrder(usable, input)
  if (toAccountId !== undefined) {
    return input.settings.autoSwitchSameVendor
      ? { kind: 'switch', toAccountId, thenContinue: input.trigger === 'exhausted' }
      : { kind: 'offer', toAccountId }
  }
  return { kind: 'none' }
}

export function earliestReset(
  ids: string[],
  exhaustedUntil: (id: string) => number | null
): { id: string; at: number } | null {
  let earliest: { id: string; at: number } | null = null
  for (const id of ids) {
    const at = exhaustedUntil(id)
    if (at !== null && (earliest === null || at < earliest.at)) earliest = { id, at }
  }
  return earliest
}

export interface AccountLimits extends AccountUsage {
  exhaustedUntil(id: string): number | null
  label(id: string): string
}

export function accountLimits(
  state: AppState,
  limits: Pick<LimitService, 'snapshot' | 'exhaustedUntil'>,
  now: () => number = Date.now,
  spaceId: string
): AccountLimits {
  return {
    remaining: (id) => remainingPct(limits.snapshot(id), now()),
    exhaustedUntil: (id) => limits.exhaustedUntil(id),
    frozen: (id) => isAccountFrozen(state, id, spaceId, now()),
    label: (id) => accountLabel(state, id)
  }
}

export function accountLabel(state: AppState, id: string): string {
  return (
    state.aiAccounts.find((a) => a.id === id)?.label ??
    t('switching.defaultLogin', {
      vendor: t(id === defaultLimitId('codex') ? 'vendor.codex' : 'vendor.claude')
    })
  )
}

export function sessionSwitchInput(
  state: AppState,
  limits: Pick<LimitService, 'snapshot' | 'exhaustedUntil'>,
  now: () => number,
  session: Session,
  trigger: SwitchInput['trigger'],
  needsSignIn: SwitchInput['needsSignIn']
): SwitchInput {
  const task = byId(state.tasks, session.taskId, 'task')
  const project = byId(state.projects, task.projectId, 'project')
  const space = byId(state.spaces, project.spaceId, 'space')
  const { remaining, exhaustedUntil, frozen } = accountLimits(state, limits, now, space.id)
  return {
    trigger,
    currentId: session.accountId ?? defaultLimitId(session.agent),
    candidates: accountIdsFor(resolveIdentity(space, project), session.agent),
    remaining,
    weeklyResetAt: (id) => weeklyResetAt(limits.snapshot(id), now()),
    exhaustedUntil,
    frozen,
    needsSignIn,
    settings: state.settings.switching
  }
}
