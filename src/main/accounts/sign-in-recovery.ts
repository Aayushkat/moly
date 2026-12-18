import type { AgentKind } from '../../shared/types'
import type { TurnErrorKind } from '../limits/live-event'

export type SignInRenewal = 'notTried' | 'renewed' | 'failed'

export interface SignInRecoveryInput {
  agent: AgentKind
  failure: TurnErrorKind
  renewal: SignInRenewal
  resent: boolean
  // What decideSwitch picks with the failed account as currentId and only the space's
  // signed-in Claude accounts as candidates, so the failed account is never offered back.
  switchTarget: string | null
  autoSwitch: boolean
}

export type SignInRecovery =
  | { kind: 'none' }
  | { kind: 'renew' }
  | { kind: 'resend' }
  | { kind: 'switch'; toAccountId: string }
  | { kind: 'ask' }

// One renewal per failed turn and one resend after it: a resent prompt that fails on sign-in
// again never renews, so recovery cannot loop.
export function decideSignInRecovery(input: SignInRecoveryInput): SignInRecovery {
  if (input.agent !== 'claude' || input.failure !== 'auth') return { kind: 'none' }
  if (!input.resent && input.renewal === 'notTried') return { kind: 'renew' }
  if (!input.resent && input.renewal === 'renewed') return { kind: 'resend' }
  return input.autoSwitch && input.switchTarget !== null
    ? { kind: 'switch', toAccountId: input.switchTarget }
    : { kind: 'ask' }
}
