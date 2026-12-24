import { t } from '../../renderer/src/strings/t'
import { needsAccountSignIn } from '../../renderer/src/account-health'
import { agentName } from '../../renderer/src/format'
import { isFreeAccount } from '../../shared/start-accounts'
import {
  accountIdsFor,
  defaultLimitId,
  HAS_DEFAULT_LOGIN,
  type AccountHealth,
  type AgentKind,
  type AppState,
  type Space
} from '../../shared/types'
import { isIsolatedSpace, spacesHoldingAccount } from '../accounts/space-accounts'
import type { LimitService } from '../limits/limit-service'
import { accountLimits } from '../limits/switch-policy'

export interface LoginFacts {
  state: AppState
  health: AccountHealth[]
  limits: Pick<LimitService, 'snapshot' | 'exhaustedUntil'>
}

/** A login a check may use; accountId null is the agent's default login. */
export interface Login {
  accountId: string | null
  standing: 'works' | 'signed-out' | 'frozen-or-at-limit'
}

// Only a login known to be gone is signed out: when its status could not be read, a new CLI version
// may be what broke, so the check tries it and shows the problem.
function loginOf(
  { state, health, limits }: LoginFacts,
  kind: AgentKind,
  accountId: string | null,
  spaceId: string | null
): Login {
  const id = accountId ?? defaultLimitId(kind)
  if (needsAccountSignIn(health.find((entry) => entry.id === id)))
    return { accountId, standing: 'signed-out' }
  const free = isFreeAccount(id, accountLimits(state, limits, Date.now, spaceId))
  return { accountId, standing: free ? 'works' : 'frozen-or-at-limit' }
}

// An isolated space shares its accounts with no other space, so a launch in either refuses them.
function keptFrom(state: AppState, accountId: string, space: Space | null): boolean {
  return spacesHoldingAccount(state, accountId).some(
    (other) =>
      other.id !== space?.id &&
      (isIsolatedSpace(other) || (space !== null && isIsolatedSpace(space)))
  )
}

/** The logins for sessions opened outside any space, in the order to try them. */
export function loginsOutsideSpaces(facts: LoginFacts, kind: AgentKind): Login[] {
  const { state } = facts
  const accounts = state.aiAccounts.filter(
    ({ id, vendor }) => vendor === kind && !keptFrom(state, id, null)
  )
  const ids = [...(HAS_DEFAULT_LOGIN[kind] ? [null] : []), ...accounts.map(({ id }) => id)]
  return ids.map((accountId) => loginOf(facts, kind, accountId, null))
}

/** The logins for sessions of the space: its accounts, and the default login where it may stand in for them. */
export function loginsOfSpace(facts: LoginFacts, space: Space, kind: AgentKind): Login[] {
  const { state } = facts
  const accounts = accountIdsFor(space.identity, kind)
    .filter(
      (id) =>
        state.aiAccounts.some((account) => account.id === id && account.vendor === kind) &&
        !keptFrom(state, id, space)
    )
    .map((id) => loginOf(facts, kind, id, space.id))
  const standsIn =
    HAS_DEFAULT_LOGIN[kind] && !isIsolatedSpace(space) && !workingAccountIds(accounts).length
  return standsIn ? [...accounts, loginOf(facts, kind, null, space.id)] : accounts
}

export function workingAccountIds(logins: Login[]): (string | null)[] {
  return logins.flatMap(({ accountId, standing }) => (standing === 'works' ? [accountId] : []))
}

export interface SpaceTarget {
  space: Space
  accountIds: [string | null, ...(string | null)[]]
}

/** The spaces with a login that works, and every login looked at, to say why when there are none. */
export function spaceTargets(
  facts: LoginFacts,
  spaces: Space[],
  kind: AgentKind
): { targets: SpaceTarget[]; logins: Login[] } {
  const looked = spaces.map((space) => ({ space, logins: loginsOfSpace(facts, space, kind) }))
  return {
    targets: looked.flatMap(({ space, logins }) => {
      const [first, ...rest] = workingAccountIds(logins)
      return first === undefined ? [] : [{ space, accountIds: [first, ...rest] }]
    }),
    logins: looked.flatMap(({ logins }) => logins)
  }
}

/** Why a check is skipped when none of these logins works; nothingToTry words an empty list. */
export function noLoginReason(kind: AgentKind, logins: Login[], nothingToTry?: string): string {
  if (!logins.length && nothingToTry !== undefined) return nothingToTry
  const signedIn = logins.some(({ standing }) => standing !== 'signed-out')
  return t(signedIn ? 'selfcheck.loginsHeldBack' : 'selfcheck.noLogin', { agent: agentName(kind) })
}
