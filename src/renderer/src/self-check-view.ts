import type { SelfCheckResult } from '../../shared/types'
import { t, type StringKey } from './strings/t'

// By check id, without the agent that ends the id of a check run once per agent.
const CHECK_NAME: Record<string, StringKey> = {
  'session-removal': 'selfcheck.names.sessionRemoval',
  'peer-refused': 'selfcheck.names.peerRefused',
  'list-agents-denied': 'selfcheck.names.listAgentsDenied',
  'config-options': 'selfcheck.names.configOptions',
  'identity-env': 'selfcheck.names.identityEnv',
  'limit-event': 'selfcheck.names.limitEvent',
  'sign-in-prompt': 'selfcheck.names.signInPrompt',
  'moly-answers': 'selfcheck.names.moly'
}

export function checkName({ id, agent }: SelfCheckResult): string {
  const key = CHECK_NAME[id.replace(`-${agent}`, '')]
  return key ? t(key) : id
}
