import { expect, it } from 'vitest'
import {
  decideSignInRecovery,
  type SignInRecoveryInput
} from '../../src/main/accounts/sign-in-recovery'

const failed: SignInRecoveryInput = {
  agent: 'claude',
  failure: 'auth',
  renewal: 'notTried',
  resent: false,
  switchTarget: 'b',
  autoSwitch: true
}

it('renews the login first', () => {
  expect(decideSignInRecovery(failed)).toEqual({ kind: 'renew' })
})

it('resends the prompt once the login is renewed', () => {
  expect(decideSignInRecovery({ ...failed, renewal: 'renewed' })).toEqual({ kind: 'resend' })
})

it('switches to the picked account when renewal fails and auto-switch is on', () => {
  expect(decideSignInRecovery({ ...failed, renewal: 'failed' })).toEqual({
    kind: 'switch',
    toAccountId: 'b'
  })
})

it.each([
  ['auto-switch is off', { autoSwitch: false }],
  ['no other account is signed in with room', { switchTarget: null }]
])('asks to sign in again when renewal fails and %s', (_, change) => {
  expect(decideSignInRecovery({ ...failed, renewal: 'failed', ...change })).toEqual({
    kind: 'ask'
  })
})

it.each(['notTried', 'renewed', 'failed'] as const)(
  'never renews or resends again after a resent prompt fails on sign-in (renewal %s)',
  (renewal) => {
    expect(decideSignInRecovery({ ...failed, renewal, resent: true })).toEqual({
      kind: 'switch',
      toAccountId: 'b'
    })
    expect(decideSignInRecovery({ ...failed, renewal, resent: true, switchTarget: null })).toEqual({
      kind: 'ask'
    })
  }
)

it.each(['exhausted', 'connection', 'incompleteTool', 'other'] as const)(
  'does nothing for a %s failure',
  (failure) => {
    expect(decideSignInRecovery({ ...failed, failure })).toEqual({ kind: 'none' })
  }
)

it.each(['codex', 'grok'] as const)('leaves %s sign-in failures alone', (agent) => {
  expect(decideSignInRecovery({ ...failed, agent })).toEqual({ kind: 'none' })
})
