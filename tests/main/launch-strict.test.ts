import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readdir, readFile, readlink, rm, symlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CLAUDE_HISTORY_DIRS } from '../../src/main/accounts/history-share'
import { createOwnConfigSet, linkAccountToSet } from '../../src/main/config/own-set'
import { cleanAmbientEnv } from '../../src/main/env-hygiene'
import {
  buildSessionLaunch,
  ensureSpaceStrictHome,
  launchKey,
  prepareSessionLaunch,
  type LaunchDeps,
  type SessionLaunch
} from '../../src/main/launch'
import { paths } from '../../src/main/paths'
import { defaultState } from '../../src/main/store'
import { strictDenyRules } from '../../src/main/strict/strict-env'
import { t } from '../../src/renderer/src/strings/t'
import type { AgentKind, AiAccount, AppState, Space } from '../../src/shared/types'
import { makeClaudeBase, makeCodexBase } from '../fixtures/config-fixtures'
import { fakeMolylabMcp } from '../fixtures/molylab-mcp'
import { sessionOf, taskOf } from '../fixtures/session'
import { onMac, systemPath } from '../fixtures/platform'

vi.mock('electron', () => ({ app: { getPath: () => '/unused' } }))

const AT = '2026-11-10T12:00:00.000Z'
const MCP_REF = 'molylab:mcp:pet:linear'

let sandbox: string
let real: string

function petState(
  opts: { agent?: AgentKind; configDir?: string | null; strict?: boolean } = {}
): AppState {
  const agent = opts.agent ?? 'claude'
  const configDir =
    opts.configDir === undefined ? join(sandbox, 'accounts', agent, 'a1') : opts.configDir
  const state = defaultState()
  const space = state.spaces[0]
  space.name = 'Pet'
  space.strictMode = opts.strict ?? true
  state.projects.push({
    id: 'project',
    spaceId: space.id,
    name: 'Repo',
    slug: 'repo',
    repoPath: '/repo',
    secrets: [],
    overrides: {}
  })
  state.tasks.push(taskOf('t1'))
  state.sessions.push(
    sessionOf('s1', { taskId: 't1', agent, accountId: configDir === null ? null : 'a1' })
  )
  if (configDir !== null) {
    state.aiAccounts.push({
      id: 'a1',
      vendor: agent,
      label: 'Pet login',
      configDir,
      email: null,
      createdAt: AT
    })
    space.identity[agent === 'claude' ? 'claudeAccountIds' : 'codexAccountIds'] = ['a1']
  }
  return state
}

function otherSpace(state: AppState): Space {
  const other: Space = {
    ...structuredClone(state.spaces[0]),
    id: 'work',
    name: 'Work',
    strictMode: false,
    identity: { ...structuredClone(state.spaces[0].identity), claudeAccountIds: [] }
  }
  state.spaces.push(other)
  return other
}

function fakeDeps(patch: Partial<LaunchDeps> = {}): Partial<LaunchDeps> {
  return {
    baseEnv: { PATH: systemPath(), HOME: real, LANG: 'C' },
    gh: async () => ({ command: '/bin/gh', args: [] }),
    ghToken: async () => 'tok-gh',
    readSecret: async () => null,
    readAccountConfig: async () => ({ file: '/cfg/.claude.json', names: [] }),
    hasRemote: async () => true,
    worktreeGitDirs: async () => null,
    repoBaseRef: async () => 'refs/heads/main',
    exists: existsSync,
    provision: async () => {},
    accountInUse: () => false,
    ...patch
  }
}

async function launch(state: AppState, deps = fakeDeps()): Promise<SessionLaunch> {
  return buildSessionLaunch(state, 's1', await prepareSessionLaunch(state, 's1', deps))
}

beforeEach(async () => {
  sandbox = await mkdtemp(join(tmpdir(), 'moly-launch-strict-'))
  real = join(sandbox, 'real')
  await mkdir(real)
  await mkdir(join(sandbox, 'accounts', 'claude', 'a1'), { recursive: true })
  await mkdir(join(sandbox, 'accounts', 'codex', 'a1'), { recursive: true })
  await mkdir(join(sandbox, 'home'))
  vi.stubEnv('HOME', join(sandbox, 'home'))
  vi.stubEnv('MOLY_HOME', join(sandbox, 'molylab'))
  vi.stubEnv('MOLY_REAL_HOME', real)
  vi.stubEnv('MOLY_CLAUDE_BASE', makeClaudeBase(sandbox, { skills: { work: 'work skill' } }))
  vi.stubEnv('MOLY_CODEX_BASE', makeCodexBase(sandbox))
})

afterEach(async () => {
  vi.unstubAllEnvs()
  await rm(sandbox, { recursive: true, force: true })
})

describe.runIf(onMac)('strict launch env', () => {
  it("a strict home never links the accounts root by another name, even outside this run's Moly home", async () => {
    const accounts = join(real, 'molylab', 'accounts')
    await mkdir(accounts, { recursive: true })
    await symlink(join(real, 'molylab'), join(real, 'moly-link'))
    vi.stubEnv('MOLY_ACCOUNTS_ROOT', accounts)
    const state = petState()
    state.settings.strictHomeLinks = ['moly-link']

    const { linked, skipped } = await ensureSpaceStrictHome(state, state.spaces[0], {
      PATH: systemPath()
    })

    expect(linked).toEqual([])
    expect(skipped).toEqual([{ rel: 'moly-link', reason: 'loop' }])
  })

  it('RF1: every key the shared-mode launch sets is present in strict mode', async () => {
    const state = petState()
    const space = state.spaces[0]
    state.githubAccounts.push({
      id: 'gh',
      login: 'pet',
      ghConfigDir: join(sandbox, 'gh'),
      createdAt: AT
    })
    space.identity.githubAccountId = 'gh'
    state.mcpServers = [
      {
        id: 'linear',
        name: 'linear',
        transport: 'http',
        url: 'https://mcp.linear.test/mcp',
        headerSecretRef: MCP_REF
      }
    ]
    space.mcpServerIds = ['linear']
    const baseEnv = {
      PATH: `${real}/.nvm/bin:/usr/bin`,
      HOME: real,
      NPM_TOKEN: 'ambient',
      SSH_AUTH_SOCK: '/tmp/agent.sock',
      LANG: 'C'
    }
    const inputs = await prepareSessionLaunch(
      state,
      's1',
      fakeDeps({
        baseEnv,
        readSecret: async (service) => (service === MCP_REF ? 'tok-linear' : null),
        molylabMcp: fakeMolylabMcp()
      })
    )

    const strict = buildSessionLaunch(state, 's1', inputs).env
    const shared = buildSessionLaunch(state, 's1', { ...inputs, strict: null }).env

    const ambient = cleanAmbientEnv(baseEnv)
    const setKeys = Object.keys(shared).filter((key) => shared[key] !== ambient[key])
    expect(setKeys).toEqual(
      expect.arrayContaining([
        'GH_TOKEN',
        'MOLY_SECRET_1',
        'MOLY_SESSION_ID',
        'GIT_CONFIG_COUNT',
        'CLAUDE_CONFIG_DIR'
      ])
    )
    for (const key of setKeys.filter((key) => key !== 'PATH')) {
      expect({ key, value: strict[key] }).toEqual({ key, value: shared[key] })
    }
    const shims = `${paths.shimsDir()}:`
    expect(shared.PATH?.startsWith(shims)).toBe(true)
    expect(strict.PATH).toBe(`${shims}/usr/bin`)
    expect(strict).not.toHaveProperty('NPM_TOKEN')
    expect(strict).not.toHaveProperty('SSH_AUTH_SOCK')
    expect(strict.LANG).toBe('C')
    expect(strict.HOME).toBe(paths.strictHome(space.id))
  })

  it.each(['claude', 'codex'] as const)(
    'the %s account folder variable stays byte-identical to configDir',
    async (agent) => {
      await mkdir(join(sandbox, 'real-accounts', 'accounts', agent, 'a1'), { recursive: true })
      await symlink(join(sandbox, 'real-accounts'), join(sandbox, 'link'))
      const configDir = join(sandbox, 'link', 'accounts', agent, 'a1')

      const { env } = await launch(petState({ agent, configDir }))

      expect(env[agent === 'claude' ? 'CLAUDE_CONFIG_DIR' : 'CODEX_HOME']).toBe(configDir)
    }
  )

  it("strict deny rules extend the isolated launch's; a non-isolated launch keeps real HOME and no Bash(security *)", async () => {
    const strict = await launch(petState())
    const shared = await launch(petState({ strict: false }))

    const sharedDeny = shared.claudeOptions.settings.permissions.deny ?? []
    expect(strict.claudeOptions.settings.permissions.deny).toEqual([
      ...sharedDeny,
      ...strictDenyRules(real)
    ])
    expect(sharedDeny).not.toContain('Bash(security *)')
    expect(shared.env.HOME).toBe(real)
  })

  it('PATH carries the shared tool folders through the strict home, so the agent CLI is found', async () => {
    await mkdir(join(real, '.local', 'bin'), { recursive: true })
    await mkdir(join(real, '.deno', 'bin'), { recursive: true })
    const state = petState()
    const home = paths.strictHome(state.spaces[0].id)

    const { env } = await launch(
      state,
      fakeDeps({ baseEnv: { PATH: `${real}/.deno/bin:${real}/.local/bin:/usr/bin`, HOME: real } })
    )

    expect(env.PATH).toBe(`${paths.shimsDir()}:${home}/.local/bin:/usr/bin`)
  })
})

describe('dedicated accounts', () => {
  it('RF5: an account whose projects link points to ~/.claude is refused before anything changes', async () => {
    const state = petState()
    const configDir = state.aiAccounts[0].configDir
    await symlink(join(paths.claudeBase(), 'projects'), join(configDir, 'projects'))
    const before = await readdir(configDir)
    const provision = vi.fn(async () => {})

    await expect(prepareSessionLaunch(state, 's1', fakeDeps({ provision }))).rejects.toThrow(
      'Account Pet login already holds history from other spaces. Add a new account for this space.'
    )
    expect(await readdir(configDir)).toEqual(before)
    expect(provision).not.toHaveBeenCalled()
    expect(existsSync(paths.strictHome(state.spaces[0].id))).toBe(false)
  })

  it('RF5: a fresh account in a strict space gets its history dirs linked to the space base', async () => {
    const state = petState()
    const configDir = state.aiAccounts[0].configDir

    const inputs = await prepareSessionLaunch(state, 's1', fakeDeps())

    expect(inputs.historyShared).toBe(true)
    const base = paths.spaceHistoryBase(state.spaces[0].id)
    for (const dir of CLAUDE_HISTORY_DIRS) {
      expect(await readlink(join(configDir, dir))).toBe(join(base, dir))
    }
  })

  it.each([
    ['identity', (other: Space) => (other.identity.claudeAccountIds = ['a1'])],
    [
      'project override',
      (other: Space, state: AppState) =>
        state.projects.push({
          id: 'work-project',
          spaceId: other.id,
          name: 'Work repo',
          slug: 'work-repo',
          repoPath: '/work',
          secrets: [],
          overrides: { claudeAccountIds: ['a1'] }
        })
    ]
  ])('an account of another space via its %s is refused naming it', async (_, use) => {
    const state = petState()
    use(otherSpace(state), state)
    const provision = vi.fn(async () => {})

    await expect(prepareSessionLaunch(state, 's1', fakeDeps({ provision }))).rejects.toThrow(
      'Account Pet login is also used by space Work. Strict and own-config spaces need accounts no other space uses — add the subscription again as a new account.'
    )
    expect(provision).not.toHaveBeenCalled()
  })

  it('a strict session on the default login is refused', async () => {
    await expect(
      prepareSessionLaunch(petState({ agent: 'codex', configDir: null }), 's1', fakeDeps())
    ).rejects.toThrow(
      'Strict and own-config spaces need their own Codex account. Add one in Space settings.'
    )
  })

  it.each([
    ['session', 'claude', 'a1'],
    ['nested', 'codex', null]
  ] as const)(
    "an ordinary space refuses an isolated space's account as the %s account",
    async (_, agent, accountId) => {
      const state = petState()
      const work = otherSpace(state)
      state.projects.push({ ...state.projects[0], id: 'work-project', spaceId: work.id })
      state.tasks.push(taskOf('t2', { projectId: 'work-project' }))
      state.sessions.push(sessionOf('s2', { taskId: 't2', agent, accountId }))
      work.identity.claudeAccountIds = ['a1']
      const provision = vi.fn(async () => {})

      await expect(prepareSessionLaunch(state, 's2', fakeDeps({ provision }))).rejects.toThrow(
        'Account Pet login is also used by space Pet.'
      )
      expect(provision).not.toHaveBeenCalled()
    }
  )
})

describe('own config set', () => {
  it.each(['claude', 'codex'] as const)(
    'refuses shared %s history in Own config without removing its links',
    async (agent) => {
      const state = petState({ agent, strict: false })
      const space = state.spaces[0]
      space.configMode = 'own'
      space.ownConfigDir = paths.spaceConfigRoot(space.id)
      await createOwnConfigSet({
        root: space.ownConfigDir,
        from: 'empty',
        claudeBase: paths.claudeBase(),
        codexBase: paths.codexBase(),
        agentsBase: paths.agentsBase()
      })
      const dirs = agent === 'codex' ? ['sessions', 'archived_sessions'] : ['projects']
      const base = agent === 'codex' ? paths.codexBase() : paths.claudeBase()
      const configDir = state.aiAccounts[0].configDir
      for (const dir of dirs) await symlink(join(base, dir), join(configDir, dir))
      await linkAccountToSet(
        state.aiAccounts[0],
        { claude: join(space.ownConfigDir, 'claude'), codex: join(space.ownConfigDir, 'codex') },
        { claude: paths.claudeBase(), codex: paths.codexBase() }
      )
      await expect(prepareSessionLaunch(state, 's1', fakeDeps())).rejects.toThrow(
        'Account Pet login already holds history from other spaces. Add a new account for this space.'
      )
      for (const dir of dirs) expect(await readlink(join(configDir, dir))).toBe(join(base, dir))
    }
  )

  it('links the account to the set instead of base provisioning; differing links on an in-use account need a restart', async () => {
    const state = petState({ strict: false })
    const space = state.spaces[0]
    space.configMode = 'own'
    space.ownConfigDir = paths.spaceConfigRoot(space.id)
    await createOwnConfigSet({
      root: space.ownConfigDir,
      from: 'empty',
      claudeBase: paths.claudeBase(),
      codexBase: paths.codexBase(),
      agentsBase: paths.agentsBase()
    })
    const configDir = state.aiAccounts[0].configDir
    await symlink(join(paths.claudeBase(), 'skills'), join(configDir, 'skills'))
    const provision = vi.fn(async () => {})

    await expect(
      prepareSessionLaunch(state, 's1', fakeDeps({ provision, accountInUse: () => true }))
    ).rejects.toThrow(
      'Account Pet login has running sessions on the previous config; restart them first.'
    )
    expect(await readlink(join(configDir, 'skills'))).toBe(join(paths.claudeBase(), 'skills'))

    const inputs = await prepareSessionLaunch(state, 's1', fakeDeps({ provision }))
    expect(await readlink(join(configDir, 'skills'))).toBe(
      join(space.ownConfigDir, 'claude', 'skills')
    )
    expect(inputs.strict).toBeNull()
    expect(provision).not.toHaveBeenCalled()

    await prepareSessionLaunch(state, 's1', fakeDeps({ provision, accountInUse: () => true }))
    expect(provision).not.toHaveBeenCalled()
  })

  it('links the nested account too; back in Shared mode the set links go and provisioning returns', async () => {
    const state = petState({ strict: false })
    const space = state.spaces[0]
    space.configMode = 'own'
    space.ownConfigDir = paths.spaceConfigRoot(space.id)
    await createOwnConfigSet({
      root: space.ownConfigDir,
      from: 'empty',
      claudeBase: paths.claudeBase(),
      codexBase: paths.codexBase(),
      agentsBase: paths.agentsBase()
    })
    const configDir = state.aiAccounts[0].configDir
    const codexDir = join(sandbox, 'accounts', 'codex', 'a1')
    state.aiAccounts.push({
      id: 'c1',
      vendor: 'codex',
      label: 'Pet Codex',
      configDir: codexDir,
      email: null,
      createdAt: AT
    })
    space.identity.codexAccountIds = ['c1']
    const provision = vi.fn<(account: AiAccount) => Promise<void>>(async () => {})

    await prepareSessionLaunch(state, 's1', fakeDeps({ provision }))
    expect(await readlink(join(codexDir, 'skills'))).toBe(
      join(space.ownConfigDir, 'codex', 'skills')
    )

    space.configMode = 'shared'
    await expect(
      prepareSessionLaunch(state, 's1', fakeDeps({ provision, accountInUse: () => true }))
    ).rejects.toThrow(
      'Account Pet login has running sessions on the previous config; restart them first.'
    )
    await prepareSessionLaunch(state, 's1', fakeDeps({ provision }))
    expect(await readdir(configDir)).not.toContain('skills')
    expect(await readdir(codexDir)).not.toContain('skills')
    expect(provision.mock.calls.map(([account]) => account.id)).toEqual(['a1', 'c1'])
  })
})

describe('strict home', () => {
  it.runIf(onMac)('prepare creates the strict home and tool-init before spawn', async () => {
    await mkdir(join(real, '.nvm', 'versions', 'node', 'v22', 'bin'), { recursive: true })
    const state = petState()
    const home = paths.strictHome(state.spaces[0].id)

    const inputs = await prepareSessionLaunch(
      state,
      's1',
      fakeDeps({ baseEnv: { PATH: `${real}/.nvm/versions/node/v22/bin:/usr/bin`, HOME: real } })
    )

    expect(inputs.strict).toMatchObject({ home, realHome: real, linked: ['.nvm'] })
    expect(await readlink(join(home, '.nvm'))).toBe(join(real, '.nvm'))
    expect(await readFile(join(home, '.molylab', 'tool-init.sh'), 'utf8')).toContain(
      '$HOME/.nvm/versions/node/v22/bin'
    )
  })

  it('switching strict or config mode marks a running launch stale', () => {
    const state = petState({ strict: false })
    const key = launchKey(state, 's1', () => true)

    state.spaces[0].strictMode = true
    expect(launchKey(state, 's1', () => true)).not.toBe(key)
    state.spaces[0].strictMode = false
    state.spaces[0].configMode = 'own'
    expect(launchKey(state, 's1', () => true)).not.toBe(key)
  })

  it('refuses a strict space on Windows before preparing its account or building the strict home', async () => {
    const state = petState()
    const provision = vi.fn(async () => {})
    await expect(
      prepareSessionLaunch(state, 's1', fakeDeps({ platform: 'windows', provision }))
    ).rejects.toThrow(t('errors.strict.notOnWindows'))
    expect(provision).not.toHaveBeenCalled()
    expect(existsSync(paths.strictHome(state.spaces[0].id))).toBe(false)
  })
})
