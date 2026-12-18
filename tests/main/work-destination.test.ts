import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { readWorkDestination } from '../../src/main/orchestrator/destination'
import type { AppState } from '../../src/shared/types'
import { fixtureGitEnv, runGit } from '../fixtures/git'
import { startState } from '../fixtures/start-accounts'

let repo: string
let state: AppState
const env = (): NodeJS.ProcessEnv => fixtureGitEnv(repo)

beforeEach(async () => {
  repo = await mkdtemp(join(tmpdir(), 'moly-destination-'))
  await runGit(env(), repo, 'init', '-q')
  await runGit(env(), repo, 'remote', 'add', 'origin', 'git@github.com:octo/app.git')
  state = startState()
  state.projects[0].repoPath = repo
  state.githubAccounts = [{ id: 'gh', login: 'octo', ghConfigDir: '/gh', createdAt: '' }]
  state.spaces[0].identity.githubAccountId = 'gh'
})
afterEach(() => rm(repo, { recursive: true, force: true }))

it('names the account gh can sign in with', async () => {
  expect(await readWorkDestination(state, 'p', env(), async () => 'token')).toMatchObject({
    kind: 'github',
    repo: 'octo/app',
    account: 'octo'
  })
})

it('shows a signed-out account as not connected', async () => {
  expect(await readWorkDestination(state, 'p', env(), async () => null)).toMatchObject({
    kind: 'github-not-connected',
    repo: 'octo/app'
  })
})

it('shows an account id with no account behind it as not connected', async () => {
  state.githubAccounts = []
  expect(await readWorkDestination(state, 'p', env(), async () => 'token')).toMatchObject({
    kind: 'github-not-connected'
  })
})
