import { realpathSync } from 'node:fs'
import { appendFile, mkdir, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { shellQuote, shPath } from '../src/main/shell-quote'
import { defaultState } from '../src/main/store'
import { newOrchestrator } from '../src/shared/orchestrator/state'
import { fixtureGitEnv, runGit } from '../tests/fixtures/git'
import { hostPlatform } from '../tests/test-home'
import { launch, seedOrchestrator, type Launched } from './launch'
import { fixtureBin, fixturePath } from './host'

export interface GithubFixture {
  // The bare repository GitHub keeps, the gh call log, and the pull requests gh lists.
  remote: string
  log: string
  pulls: string
  opened: string
}

export function listing(nodes: unknown[]): string {
  return JSON.stringify({
    data: { viewer: { login: 'test-login' }, repository: { pullRequests: { nodes } } }
  })
}

export function pullNode(branch: string, head: string, conclusion: 'FAILURE' | 'SUCCESS'): unknown {
  return {
    number: 1,
    url: 'https://github.com/acme/notes-app/pull/1',
    updatedAt: '2026-11-16T09:00:00Z',
    isDraft: false,
    isCrossRepository: false,
    headRefName: branch,
    headRefOid: head,
    baseRefName: 'main',
    mergeable: 'MERGEABLE',
    reviewDecision: null,
    author: { login: 'test-login' },
    reviewRequests: { nodes: [] },
    reviewThreads: { nodes: [] },
    commits: {
      nodes: [
        {
          commit: {
            statusCheckRollup: {
              contexts: { nodes: [{ __typename: 'CheckRun', status: 'COMPLETED', conclusion }] }
            }
          }
        }
      ]
    }
  }
}

// gh's arguments in the order Moly called it.
export async function ghCalls(log: string): Promise<string[][]> {
  return (await readFile(log, 'utf8'))
    .trim()
    .split('\n')
    .map((entry) => (JSON.parse(entry) as { argv: string[] }).argv)
}

// The project's origin is github.com over ssh, which the fake ssh serves from a bare repository;
// the space has a GitHub account, so tasks go to GitHub. With sendEachTask each task opens its own
// pull request; without it accepted tasks wait on the ready-to-send branch.
export async function launchGithubProject(o: {
  sendEachTask: boolean
}): Promise<Launched & { fixture: GithubFixture }> {
  let fixture: GithubFixture | null = null
  const launched = await launch(async (dir) => {
    fixture = {
      remote: join(dir, 'github', 'acme', 'notes-app.git'),
      log: join(dir, 'gh.log'),
      pulls: join(dir, 'pulls.json'),
      opened: join(dir, 'opened.json')
    }
    return seed(dir, fixture, o.sendEachTask)
  })
  if (!fixture) throw new Error('No GitHub fixture')
  return { ...launched, fixture }
}

async function seed(
  dir: string,
  fixture: GithubFixture,
  sendEachTask: boolean
): Promise<NodeJS.ProcessEnv> {
  const env = fixtureGitEnv(dir)
  const repo = join(dir, 'notes-app')
  await runGit(env, dir, 'init', '--bare', '-q', '-b', 'main', fixture.remote)
  await runGit(env, repo, 'remote', 'add', 'origin', 'git@github.com:acme/notes-app.git')
  await runGit(env, repo, 'config', 'ssh.variant', 'simple')
  await runGit(
    env,
    repo,
    'config',
    'core.sshCommand',
    [process.execPath, resolve('tests/fixtures/fake-github-ssh.mjs'), join(dir, 'github')]
      .map((part) => shellQuote(shPath(part, hostPlatform)))
      .join(' ')
  )
  await runGit(env, repo, 'push', '-q', 'origin', 'main')
  await appendFile(join(repo, '.git', 'info', 'exclude'), 'fake-replies.json\n')
  await writeFile(fixture.pulls, listing([]))

  const state = defaultState()
  const space = state.spaces[0]
  space.identity.commitName = 'Fixture'
  space.identity.commitEmail = 'fixture@users.noreply.github.com'
  const ghConfigDir = join(dir, 'gh', 'test-login')
  await mkdir(ghConfigDir, { recursive: true })
  await writeFile(join(ghConfigDir, '.stub-token'), 'fake-token\n')
  state.githubAccounts.push({
    id: 'github',
    login: 'test-login',
    ghConfigDir,
    createdAt: '2026-01-01T00:00:00.000Z'
  })
  space.identity.githubAccountId = 'github'
  state.projects.push({
    id: 'project',
    spaceId: space.id,
    name: 'notes-app',
    slug: 'notes-app',
    repoPath: realpathSync(repo),
    secrets: [],
    overrides: {}
  })
  await mkdir(join(dir, 'user-data'), { recursive: true })
  await writeFile(join(dir, 'user-data', 'state.json'), JSON.stringify(state))
  const orchestrator = newOrchestrator('project', [])
  orchestrator.settings.sendEachTask = sendEachTask
  await seedOrchestrator(dir, orchestrator)
  return {
    MOLY_RESOLVING_SHELL_ENV: '1',
    STUB_GH_PULLS: fixture.pulls,
    STUB_GH_OPENED: fixture.opened,
    STUB_GH_REMOTE: fixture.remote,
    STUB_LOG: fixture.log,
    PATH: fixturePath([fixtureBin()])
  }
}
