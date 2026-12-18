import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { catchUpTarget, opensPulls, projectGh } from '../../src/main/orchestrator/pull-request'
import type { CliCommand } from '../../src/main/agents/cli-command'
import type { runGh } from '../../src/main/pull-requests/reader'
import { t } from '../../src/renderer/src/strings/t'
import { fixtureGitEnv, runGit } from '../fixtures/git'

const GH: CliCommand = { command: '/bin/gh', args: [] }

describe('opensPulls', () => {
  const github = 'git@github.com:acme/shop.git'

  it('goes through a pull request only with a GitHub origin and the space account', () => {
    expect(opensPulls({ origin: github, ghToken: true })).toBe(true)
    expect(opensPulls({ origin: 'https://github.com/acme/shop.git', ghToken: true })).toBe(true)
  })

  it('merges on this Mac without an origin, with one elsewhere or without the account', () => {
    expect(opensPulls({ origin: null, ghToken: true })).toBe(false)
    expect(opensPulls({ origin: 'https://gitlab.com/acme/shop.git', ghToken: true })).toBe(false)
    expect(opensPulls({ origin: github, ghToken: false })).toBe(false)
  })
})

describe('in a repository', () => {
  let root: string
  let repo: string
  let env: NodeJS.ProcessEnv

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'moly-pull-request-'))
    repo = join(root, 'repo')
    env = fixtureGitEnv(root)
    await mkdir(repo)
    await runGit(env, repo, 'init', '-b', 'main')
    await writeFile(join(repo, 'README.md'), 'fixture\n')
    await runGit(env, repo, 'add', '.')
    await runGit(env, repo, 'commit', '-m', 'Initial')
  })

  afterEach(async () => {
    await rm(root, { recursive: true, force: true })
  })

  it('gives no gh without an origin on GitHub, and never looks for gh there', async () => {
    const findGh = vi.fn(async () => GH)
    expect(await projectGh(repo, { ...env, GH_TOKEN: 'token' }, findGh)).toBeNull()
    await runGit(env, repo, 'remote', 'add', 'origin', 'https://gitlab.com/acme/shop.git')
    expect(await projectGh(repo, { ...env, GH_TOKEN: 'token' }, findGh)).toBeNull()
    expect(findGh).not.toHaveBeenCalled()
  })

  it('gives no gh on GitHub when gh is not installed', async () => {
    await runGit(env, repo, 'remote', 'add', 'origin', 'git@github.com:acme/shop.git')
    expect(await projectGh(repo, { ...env, GH_TOKEN: 'token' }, async () => null)).toBeNull()
  })

  it('reads the pull request gh opened from output in CRLF', async () => {
    await runGit(env, repo, 'remote', 'add', 'origin', 'git@github.com:acme/shop.git')
    const run = vi.fn<typeof runGh>(
      async () => 'Creating pull request\r\nhttps://github.com/acme/shop/pull/12\r\n'
    )
    const gh = await projectGh(repo, { ...env, GH_TOKEN: 'token' }, async () => GH, run)
    if (!gh) throw new Error('No gh')
    expect(
      await gh.open({ branch: 'add-hello', target: 'main', title: 'Add hello', body: 'Hello' })
    ).toEqual({ number: 12, url: 'https://github.com/acme/shop/pull/12' })
  })

  it('opens, merges and reads a pull request through gh in the project folder', async () => {
    await runGit(env, repo, 'remote', 'add', 'origin', 'git@github.com:acme/shop.git')
    const ghEnv = { ...env, GH_TOKEN: 'token' }
    const run = vi.fn<typeof runGh>(async (_file, args) =>
      args[1] === 'create'
        ? 'Creating pull request\nhttps://github.com/acme/shop/pull/12\n'
        : args[1] === 'view'
          ? '{"state":"MERGED"}'
          : ''
    )
    const gh = await projectGh(repo, ghEnv, async () => GH, run)
    if (!gh) throw new Error('No gh')
    expect(
      await gh.open({ branch: 'add-hello', target: 'main', title: 'Add hello', body: 'Hello' })
    ).toEqual({ number: 12, url: 'https://github.com/acme/shop/pull/12' })
    await gh.merge(12, 'abc')
    expect(await gh.state(12)).toBe('MERGED')
    expect(run.mock.calls.map(([gh, args, { cwd }]) => [gh.command, args, cwd])).toEqual([
      [
        '/bin/gh',
        [
          'pr',
          'create',
          '--base',
          'main',
          '--head',
          'add-hello',
          '--title',
          'Add hello',
          '--body',
          'Hello'
        ],
        repo
      ],
      ['/bin/gh', ['pr', 'merge', '12', '--merge', '--match-head-commit', 'abc'], repo],
      ['/bin/gh', ['pr', 'view', '12', '--json', 'state'], repo]
    ])
  })

  it('says what gh said when it fails, and what it could not read', async () => {
    await runGit(env, repo, 'remote', 'add', 'origin', 'git@github.com:acme/shop.git')
    const failure = Object.assign(new Error('Command failed'), {
      stderr: '\nGraphQL: Pull request is not mergeable (mergePullRequest)\n'
    })
    const run = vi.fn(async (_gh: CliCommand, args: string[]) => {
      if (args[1] === 'merge') throw failure
      return 'no link here\n'
    })
    const gh = await projectGh(repo, { ...env, GH_TOKEN: 'token' }, async () => GH, run)
    if (!gh) throw new Error('No gh')
    await expect(gh.merge(1, 'abc')).rejects.toThrow(
      t('orchestrator.pull.ghFailed', {
        reason: 'GraphQL: Pull request is not mergeable (mergePullRequest)'
      })
    )
    await expect(gh.open({ branch: 'b', target: 'main', title: 'B', body: '' })).rejects.toThrow(
      t('orchestrator.pull.unreadable', { output: 'no link here' })
    )
  })

  it('catches the target up with what GitHub merged, checked out or not, and only forward', async () => {
    const origin = join(root, 'origin.git')
    await runGit(env, root, 'init', '--bare', '-b', 'main', origin)
    await runGit(env, repo, 'remote', 'add', 'origin', origin)
    await runGit(env, repo, 'push', 'origin', 'main')
    await runGit(env, repo, 'checkout', '-b', 'work')
    await writeFile(join(repo, 'merged.txt'), 'merged\n')
    await runGit(env, repo, 'add', '.')
    await runGit(env, repo, 'commit', '-m', 'Merged on GitHub')
    const merged = await runGit(env, repo, 'rev-parse', 'HEAD')
    await runGit(env, repo, 'push', 'origin', 'work')
    await runGit(env, origin, 'update-ref', 'refs/heads/main', merged)

    expect((await catchUpTarget(repo, 'main', env)).behind).toBeNull()
    expect(await runGit(env, repo, 'rev-parse', 'main')).toBe(merged)

    await runGit(env, repo, 'checkout', '-q', 'main')
    await runGit(env, repo, 'commit', '--allow-empty', '-m', 'Only here')
    const elsewhere = await runGit(
      env,
      repo,
      'commit-tree',
      `${merged}^{tree}`,
      '-p',
      merged,
      '-m',
      'Only on GitHub'
    )
    await runGit(env, repo, 'push', '--force', 'origin', `${elsewhere}:refs/heads/main`)
    const here = await runGit(env, repo, 'rev-parse', 'main')
    expect((await catchUpTarget(repo, 'main', env)).behind).not.toBeNull()
    expect(await runGit(env, repo, 'rev-parse', 'main')).toBe(here)
  })
})
