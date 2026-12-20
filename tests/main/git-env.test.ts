import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { gitIdentityEnv, projectGitEnv } from '../../src/main/git-env'
import { defaultState } from '../../src/main/store'
import type { AppState } from '../../src/shared/types'
import { exec, fixtureGitEnv, gitConfigEntries, runGit } from '../fixtures/git'
import { IDENTITY } from '../fixtures/identity'
import { FIXTURE_BIN, fakeCommand } from '../fixtures/fake-cli'
import { shell } from '../fixtures/platform'
import { shellQuote } from '../../src/main/shell-quote'

const GH_STUB = fakeCommand(FIXTURE_BIN, 'gh')
const AT = '2026-11-09T12:00:00.000Z'

// Starting ssh can take seconds under load; fail on the assertion, not the clock.
const SSH_TEST_TIMEOUT_MS = 15_000

let sandbox: string

function stateWithGithub(ghConfigDir: string): AppState {
  const state = defaultState()
  const space = state.spaces[0]
  space.identity = {
    ...space.identity,
    githubAccountId: 'g1',
    commitName: IDENTITY.name,
    commitEmail: IDENTITY.email,
    sshKeyPath: '/k/id work'
  }
  state.githubAccounts.push({ id: 'g1', login: 'octo', ghConfigDir, createdAt: AT })
  state.projects.push({
    id: 'project',
    spaceId: space.id,
    name: 'Repo',
    slug: 'repo',
    repoPath: '/repo',
    secrets: [],
    overrides: {}
  })
  return state
}

async function sshSpace(sshKeyPath: string | null): Promise<NodeJS.ProcessEnv> {
  const state = stateWithGithub('/accounts/github/g1')
  state.spaces[0].identity.githubAccountId = null
  state.spaces[0].identity.sshKeyPath = sshKeyPath
  return projectGitEnv(state, 'project', {
    baseEnv: { SSH_AUTH_SOCK: '/ambient-agent' },
    exists: () => true
  })
}

function sshCommand(env: NodeJS.ProcessEnv): string | undefined {
  return gitConfigEntries(env).find(([key]) => key === 'core.sshCommand')?.[1]
}

beforeEach(async () => {
  sandbox = await mkdtemp(join(tmpdir(), 'moly-git-env-'))
})

afterEach(async () => {
  await rm(sandbox, { recursive: true, force: true })
})

describe('gitIdentityEnv', () => {
  const identity = { ...defaultState().spaces[0].identity, commitName: IDENTITY.name }
  const baseEnv = { GIT_CONFIG_COUNT: '3', GIT_CONFIG_KEY_0: 'core.pager' }

  it('turns on long paths first on windows and keeps the other entries in order', () => {
    const mac = gitIdentityEnv(baseEnv, identity, { github: null }, 'mac')
    const windows = gitIdentityEnv(baseEnv, identity, { github: null }, 'windows')
    expect(gitConfigEntries(windows)).toEqual([
      ['core.longpaths', 'true'],
      ...gitConfigEntries(mac)
    ])
    expect(Number(windows['GIT_CONFIG_COUNT'])).toBe(Number(mac['GIT_CONFIG_COUNT']) + 1)
  })

  it('has no long paths entry on mac', () => {
    const env = gitIdentityEnv(baseEnv, identity, { github: null }, 'mac')
    expect(gitConfigEntries(env).map(([key]) => key)).not.toContain('core.longpaths')
    expect(gitConfigEntries(env).map(([key]) => key)).not.toContain('core.pager')
  })

  it('names a gh with leading arguments in the credential helper, each quoted', () => {
    const github = stateWithGithub('/accounts/github/g1').githubAccounts[0]
    const gh = { command: 'C:\\node.exe', args: ['C:\\gh it\\gh.js'] }
    const env = gitIdentityEnv(baseEnv, identity, { github, gh, ghToken: 'tok' }, 'mac')
    expect(gitConfigEntries(env).at(-1)).toEqual([
      'credential.https://github.com.helper',
      "!'C:\\node.exe' 'C:\\gh it\\gh.js' auth git-credential"
    ])
  })

  const sshCommandOn = (sshKeyPath: string, on: 'mac' | 'windows'): string | undefined =>
    sshCommand(gitIdentityEnv(baseEnv, { ...identity, sshKeyPath }, { github: null }, on))
  const helperOn = (command: string, args: string[], on: 'mac' | 'windows'): string | undefined => {
    const github = stateWithGithub('/accounts/github/g1').githubAccounts[0]
    const git = { github, gh: { command, args }, ghToken: 'tok' }
    return gitConfigEntries(gitIdentityEnv(baseEnv, identity, git, on)).at(-1)?.[1]
  }

  it('windows: writes the ssh key path with forward slashes', () => {
    expect(sshCommandOn('C:\\Users\\a b\\.ssh\\id_ed25519', 'windows')).toBe(
      `ssh -F /dev/null -o 'IdentityFile="C:/Users/a b/.ssh/id_ed25519"' -o IdentitiesOnly=yes`
    )
  })

  it("windows: escapes % and ' in the key path as on mac", () => {
    expect(sshCommandOn("C:\\k\\50% o'k", 'windows')).toBe(
      `ssh -F /dev/null -o 'IdentityFile="C:/k/50%% o'\\''k"' -o IdentitiesOnly=yes`
    )
  })

  it('windows: writes each part of the credential helper with forward slashes, quoted', () => {
    expect(helperOn('C:\\Program Files\\GitHub CLI\\gh.exe', [], 'windows')).toBe(
      "!'C:/Program Files/GitHub CLI/gh.exe' auth git-credential"
    )
    expect(helperOn('C:\\node.exe', ['C:\\x y\\gh.js'], 'windows')).toBe(
      "!'C:/node.exe' 'C:/x y/gh.js' auth git-credential"
    )
  })

  it('mac: keeps the key path and helper as given', () => {
    expect(sshCommandOn("/k/50% o'k", 'mac')).toBe(
      `ssh -F /dev/null -o 'IdentityFile="/k/50%% o'\\''k"' -o IdentitiesOnly=yes`
    )
    expect(helperOn('/opt/gh dir/gh', [], 'mac')).toBe("!'/opt/gh dir/gh' auth git-credential")
  })
})

describe('projectGitEnv', () => {
  it('with no GitHub login, the github.com helper is only cleared and no GH_TOKEN is set', async () => {
    const state = stateWithGithub('/accounts/github/g1')
    state.spaces[0].identity.githubAccountId = null
    const gh = vi.fn()
    const ghToken = vi.fn()
    const env = await projectGitEnv(state, 'project', {
      baseEnv: { GH_TOKEN: 'ambient', GITHUB_TOKEN: 'ambient', GH_CONFIG_DIR: '/other' },
      gh,
      ghToken,
      exists: () => true
    })
    expect(
      gitConfigEntries(env).filter(([key]) => key === 'credential.https://github.com.helper')
    ).toEqual([['credential.https://github.com.helper', '']])
    expect(env).not.toHaveProperty('GH_TOKEN')
    expect(env).not.toHaveProperty('GITHUB_TOKEN')
    expect(env).not.toHaveProperty('GH_CONFIG_DIR')
    expect(gh).not.toHaveBeenCalled()
    expect(ghToken).not.toHaveBeenCalled()
  })

  it('app-owned git without a GitHub login cannot use global credential helpers', async () => {
    const state = stateWithGithub('/accounts/github/g1')
    state.spaces[0].identity.githubAccountId = null
    state.spaces[0].identity.sshKeyPath = null
    const repo = join(sandbox, 'repo')
    await mkdir(repo)
    const baseEnv = { ...fixtureGitEnv(sandbox), GIT_CONFIG_GLOBAL: join(sandbox, 'gitconfig') }
    await runGit(baseEnv, repo, 'init', '--quiet')
    const helper = '!f() { echo username=ambient; echo password=dummy; }; f'
    await runGit(baseEnv, repo, 'config', '--global', 'credential.helper', helper)
    await runGit(
      baseEnv,
      repo,
      'config',
      '--global',
      'credential.https://github.com.helper',
      helper
    )
    const env = await projectGitEnv(state, 'project', { baseEnv })
    await expect(
      exec(
        await shell(),
        ['-c', "printf 'protocol=https\\nhost=github.com\\n\\n' | git credential fill"],
        {
          cwd: repo,
          env
        }
      )
    ).rejects.toThrow('could not read Username')
  })

  it('rejects a stored SSH key path containing variable expansion', async () => {
    const key = join(sandbox, '${HOME}')
    await writeFile(key, '')
    await expect(sshSpace(key)).rejects.toThrow('SSH key paths with ${…} are not supported')
  })

  it(
    'a space with a key offers only that key, even when the file is unreadable',
    async () => {
      const env = await sshSpace("/keys/space's key")
      const command = sshCommand(env)
      if (!command) throw new Error('Missing core.sshCommand')
      const { stdout } = await exec(await shell(), ['-c', `${command} -G github.com`])
      const lines = stdout.split('\n')
      expect(lines.filter((line) => line.startsWith('identityfile '))).toEqual([
        "identityfile /keys/space's key"
      ])
      expect(lines).toContain('identitiesonly yes')
    },
    SSH_TEST_TIMEOUT_MS
  )

  it("a space without a key keeps the user's ssh config and agent", async () => {
    const env = await sshSpace(null)
    expect(sshCommand(env)).toBeUndefined()
    expect(env['SSH_AUTH_SOCK']).toBe('/ambient-agent')
  })

  it('a GitHub account gives GH_CONFIG_DIR, GH_TOKEN from its own login, GH_PROMPT_DISABLED and the git entries in order', async () => {
    const tokenRequests: string[][] = []
    const env = await projectGitEnv(stateWithGithub('/accounts/github/g1'), 'project', {
      baseEnv: {},
      gh: async () => ({ command: '/bin/gh', args: [] }),
      ghToken: async (dir, login) => {
        tokenRequests.push([dir, login])
        return 'tok-octo'
      },
      exists: () => true
    })

    expect(tokenRequests).toEqual([['/accounts/github/g1', 'octo']])
    expect(env).toMatchObject({
      GH_CONFIG_DIR: '/accounts/github/g1',
      GH_TOKEN: 'tok-octo',
      GH_PROMPT_DISABLED: '1',
      GIT_CONFIG_COUNT: '9'
    })
    expect(gitConfigEntries(env)).toEqual([
      ['user.name', IDENTITY.name],
      ['user.email', IDENTITY.email],
      ['author.name', IDENTITY.name],
      ['author.email', IDENTITY.email],
      ['committer.name', IDENTITY.name],
      ['committer.email', IDENTITY.email],
      [
        'core.sshCommand',
        'ssh -F /dev/null -o \'IdentityFile="/k/id work"\' -o IdentitiesOnly=yes'
      ],
      ['credential.https://github.com.helper', ''],
      ['credential.https://github.com.helper', "!'/bin/gh' auth git-credential"]
    ])
  })

  it("app-owned git uses the space's gh helper and token, not the ambient ones", async () => {
    const ghConfigDir = join(sandbox, 'gh')
    const repo = join(sandbox, 'repo')
    await mkdir(ghConfigDir)
    await mkdir(repo)
    await writeFile(join(ghConfigDir, '.stub-token'), 'tok-octo')
    await runGit(fixtureGitEnv(sandbox), repo, 'init', '--quiet')
    const state = stateWithGithub(ghConfigDir)
    state.spaces[0].identity.sshKeyPath = null
    const baseEnv = {
      ...fixtureGitEnv(sandbox),
      GH_TOKEN: 'ambient',
      GIT_CONFIG_PARAMETERS: "'credential.https://github.com.helper'='ambient'"
    }

    const env = await projectGitEnv(state, 'project', {
      baseEnv,
      gh: async () => GH_STUB
    })

    expect(env['GH_TOKEN']).toBe('tok-octo')
    expect(
      await runGit(
        env,
        repo,
        'config',
        '--get-urlmatch',
        'credential.helper',
        'https://github.com/a/b'
      )
    ).toBe(`!${[GH_STUB.command, ...GH_STUB.args].map(shellQuote).join(' ')} auth git-credential`)
  })

  it('an unavailable gh token throws instead of falling back to another login', async () => {
    const pending = projectGitEnv(stateWithGithub('/accounts/github/g1'), 'project', {
      baseEnv: { GH_TOKEN: 'ambient' },
      gh: async () => ({ command: '/bin/gh', args: [] }),
      ghToken: async () => null,
      exists: () => true
    })

    await expect(pending).rejects.toThrow(
      'GitHub account octo is signed out. Sign in again from Accounts.'
    )
  })
})
