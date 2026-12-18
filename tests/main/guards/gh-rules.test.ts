import { expect, it } from 'vitest'
import { ghRefusal, parseGh } from '../../../src/main/guards/gh-rules'
import type { GuardEnv } from '../../../src/main/guards/guard-env'

const session: GuardEnv = { MOLY_SESSION_ID: 's1', GH_TOKEN: 't' }

function verdict(args: string[], env: GuardEnv = session): string | null {
  return ghRefusal(parseGh(args), env, 'mac')?.message ?? null
}

const PR_MERGE = "gh pr merge is blocked by this project's merge policy"
const API_MERGE = "merging through gh api is blocked by this project's merge policy"
const REFUSED = 'This command is not available in this session.'

it.each([
  [['pr', 'merge', '1'], 'pr', PR_MERGE],
  [['-R', 'o/r', 'pr', 'merge'], 'pr', PR_MERGE],
  [['pr', '--repo=o/r', 'merge'], 'manual', PR_MERGE],
  [['', 'pr', 'merge', '1'], 'pr', PR_MERGE],
  [['--', 'pr', 'merge'], 'pr', PR_MERGE],
  [['pr', 'merge'], 'direct', null],
  [['pr', 'merge'], 'pr-auto', null],
  [['pr', 'merge'], 'xyz', null],
  [['api', '-f', 'x=/merges', 'repos/o/r/issues'], 'pr', null],
  [['api', 'repos/o/r/merges?x#y'], 'pr', API_MERGE],
  [['api', '/repos/o/r/pulls/12/merge/'], 'pr', API_MERGE],
  [['api', '/repos/o/r/pulls/12/merge/'], 'pr-auto', null],
  [['api', 'repos/o/r/pulls/1/x/merge'], 'pr', API_MERGE],
  [['api', 'repos/o/r/pulls/x/merge'], 'pr', null],
  [['api', 'merges'], 'pr', null],
  [['api', 'repos/o/r/merges'], 'xyz', API_MERGE],
  [['api', 'repos/o/r/merges'], 'direct', null]
])('gh %j under %s', (args, policy, message) => {
  const found = verdict(args, { ...session, MOLY_MERGE_POLICY: policy })
  if (message === null) expect(found).toBeNull()
  else expect(found).toContain(message)
})

it('reads an empty merge policy as pr', () => {
  expect(verdict(['pr', 'merge'], { ...session, MOLY_MERGE_POLICY: '' })).toContain('(pr)')
})

it.each([
  [['auth', 'status', '-t']],
  [['auth', '-t', 'x', 'status']],
  [['auth', 'status', '--show-token=1']],
  [['auth', 'token']]
])('refuses %j inside a session', (args) => {
  expect(verdict(args)).toBe(REFUSED)
})

it('allows stored login commands outside a session', () => {
  expect(verdict(['auth', 'token'], {})).toBeNull()
})

it('refuses inside a session without a token or with a foreign folder, before the merge rules', () => {
  expect(verdict(['pr', 'merge'], { MOLY_SESSION_ID: 's1' })).toBe(REFUSED)
  expect(
    verdict(['pr', 'merge'], { ...session, GH_CONFIG_DIR: '/a', MOLY_GH_CONFIG_DIR: '/b' })
  ).toBe(REFUSED)
})

it('never puts the caller arguments in a message', () => {
  const secret = 'repos/secret-owner/r/merges'
  expect(verdict(['api', secret])).not.toContain('secret-owner')
})
