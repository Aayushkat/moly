import { expect, it, vi } from 'vitest'
import { GithubSignedOut } from '../../../src/main/git-env'
import { readRepositoryPulls, type PullReaderDeps } from '../../../src/main/pull-requests/reader'

const project = { id: 'shop', repoPath: '/repos/shop' }
const GITHUB =
  'origin\tgit@github.com:acme/shop.git (fetch)\norigin\tgit@github.com:acme/shop.git (push)\n'
const LISTING = JSON.stringify({
  data: { viewer: { login: 'pat' }, repository: { pullRequests: { nodes: [] } } }
})

function deps(o: Partial<PullReaderDeps> = {}): PullReaderDeps {
  return {
    remotes: async () => GITHUB,
    gh: async () => ({ command: '/bin/gh', args: [] }),
    gitEnv: async () => ({ GH_TOKEN: 'token', PATH: '/bin' }),
    run: vi.fn(async () => LISTING),
    ...o
  }
}

it('lists all open pull requests of the repository in one gh call with the space account', async () => {
  const d = deps()
  expect(await readRepositoryPulls(project, d)).toEqual({ kind: 'read', viewer: 'pat', pulls: [] })
  expect(d.run).toHaveBeenCalledTimes(1)
  expect(d.run).toHaveBeenCalledWith(
    { command: '/bin/gh', args: [] },
    expect.arrayContaining(['api', 'graphql', 'owner={owner}', 'repo={repo}']),
    { cwd: '/repos/shop', env: { GH_TOKEN: 'token', PATH: '/bin' } }
  )
})

it('reads nothing for a repository with no remote', async () => {
  const d = deps({ remotes: async () => '' })
  expect(await readRepositoryPulls(project, d)).toBeNull()
  expect(d.run).not.toHaveBeenCalled()
})

it('names the problem when the remote is elsewhere, gh is missing or nobody is signed in', async () => {
  const failed = (o: Partial<PullReaderDeps>): Promise<unknown> =>
    readRepositoryPulls(project, deps(o))
  expect(
    await failed({ remotes: async () => 'origin\thttps://gitlab.com/acme/shop.git (fetch)\n' })
  ).toEqual({
    kind: 'failed',
    problem: 'notGithub',
    detail: null
  })
  expect(await failed({ gh: async () => null })).toMatchObject({ problem: 'ghMissing' })
  expect(await failed({ gitEnv: async () => ({ PATH: '/bin' }) })).toMatchObject({
    problem: 'signedOut'
  })
  expect(
    await failed({
      gitEnv: () => Promise.reject(new GithubSignedOut('GitHub account pat is signed out.'))
    })
  ).toMatchObject({ problem: 'signedOut' })
  expect(await failed({ gitEnv: () => Promise.reject(new Error('SSH key missing')) })).toEqual({
    kind: 'failed',
    problem: 'failed',
    detail: 'SSH key missing'
  })
  expect(
    await failed({
      run: () => Promise.reject(Object.assign(new Error('Command failed'), { stderr: 'HTTP 401' }))
    })
  ).toMatchObject({ problem: 'signedOut' })
  expect(await failed({ run: async () => '{}' })).toMatchObject({ problem: 'failed' })
})
