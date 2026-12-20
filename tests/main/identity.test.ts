import { describe, expect, it } from 'vitest'
import { resolveIdentity } from '../../src/shared/overrides'
import {
  accountIdsFor,
  EMPTY_IDENTITY,
  type McpServerConfig,
  type Project,
  type Space
} from '../../src/shared/types'
import { defaultState } from '../../src/main/store'
import { resolveMcpServers } from '../../src/shared/mcp-assignment'
import {
  unfrozenAccountId,
  pickAccountId,
  mcpSecretService,
  envSecretAccount,
  stagedMcpSecretService,
  ownedMcpSecretRef,
  mcpCredentials,
  unusedCredentials
} from '../../src/main/identity'

function fixtures(overrides: Project['overrides'] = {}): { space: Space; project: Project } {
  const state = defaultState()
  const space = state.spaces[0]
  space.identity = {
    claudeAccountIds: ['c1'],
    codexAccountIds: ['x2', 'x1'],
    grokAccountId: null,
    linearAccountId: null,
    jiraAccountId: null,
    higgsfieldAccountId: null,
    githubAccountId: 'g1',
    commitName: 'Space',
    commitEmail: 'space@example.com',
    sshKeyPath: '/keys/space'
  }
  const project: Project = {
    id: 'project',
    spaceId: space.id,
    name: 'Example',
    slug: 'example',
    secrets: [],
    repoPath: '/repo',
    overrides
  }
  return { space, project }
}

describe('identity', () => {
  it('accountIdsFor(grok) is empty without an account and the id with one', () => {
    expect(accountIdsFor(EMPTY_IDENTITY, 'grok')).toEqual([])
    expect(accountIdsFor({ ...EMPTY_IDENTITY, grokAccountId: 'g1' }, 'grok')).toEqual(['g1'])
  })

  it('absent, null and [] overrides inherit; a set value overrides', () => {
    const { space, project } = fixtures({ githubAccountId: null, claudeAccountIds: [] })
    expect(resolveIdentity(space, project)).toEqual(space.identity)
    project.overrides = {
      githubAccountId: 'g2',
      claudeAccountIds: ['c2'],
      codexAccountIds: ['x3'],
      grokAccountId: 'k2',
      commitName: 'Project',
      commitEmail: 'project@example.com',
      sshKeyPath: '/keys/project'
    }
    expect(resolveIdentity(space, project)).toEqual({
      ...project.overrides,
      linearAccountId: null,
      jiraAccountId: null,
      higgsfieldAccountId: null
    })
    project.overrides = {
      commitName: null,
      commitEmail: null,
      sshKeyPath: null,
      codexAccountIds: []
    }
    expect(resolveIdentity(space, project)).toEqual(space.identity)
    Reflect.set(project.overrides, 'claudeAccountIds', null)
    Reflect.set(project.overrides, 'codexAccountIds', null)
    expect(resolveIdentity(space, project)).toEqual(space.identity)
    project.overrides = { githubAccountId: 'g2' }
    expect(resolveIdentity(space, project)).toEqual({ ...space.identity, githubAccountId: 'g2' })
  })

  it('pickAccountId returns the first id or null for the default login', () => {
    const { space } = fixtures()
    expect(pickAccountId(space.identity, 'codex')).toBe('x2')
    expect(pickAccountId(space.identity, 'claude')).toBe('c1')
    expect(pickAccountId(EMPTY_IDENTITY, 'codex')).toBeNull()
    expect(pickAccountId(EMPTY_IDENTITY, 'claude')).toBeNull()
  })

  it('a project uses its space servers, minus the ones it switches off, plus the ones it switches on', () => {
    const { space, project } = fixtures()
    const server = (id: string): McpServerConfig => ({
      id,
      name: id,
      transport: 'stdio',
      command: id
    })
    const servers = ['a', 'b', 'c', 'd'].map(server)
    space.mcpServerIds = ['c', 'a']
    expect(resolveMcpServers(servers, space, project).map(({ id }) => id)).toEqual(['a', 'c'])
    project.overrides.mcpOverlay = { enabled: ['d'], disabled: ['a'] }
    expect(resolveMcpServers(servers, space, project).map(({ id }) => id)).toEqual(['c', 'd'])
    expect(resolveMcpServers(servers.slice(0, 3), space, project).map(({ id }) => id)).toEqual([
      'c'
    ])
  })

  it('names MCP secret services and accounts', () => {
    expect(mcpSecretService('server')).toBe('molylab:mcp-server:server')
    expect(envSecretAccount('API_TOKEN')).toBe('env:API_TOKEN')
  })

  it('keeps revision services and confines foreign refs to the server', () => {
    const staged = stagedMcpSecretService('server', 2)
    expect(staged).toBe('molylab:mcp-server:server:2')
    expect(ownedMcpSecretRef('server', staged)).toBe(staged)
    for (const ref of [
      'foreign',
      stagedMcpSecretService('other', 2),
      'molylab:mcp:space:server:2'
    ]) {
      expect(ownedMcpSecretRef('server', ref)).toBe(mcpSecretService('server'))
    }
  })

  it('collects server-keyed HTTP and stdio credentials and finds unused pairs', () => {
    const service = stagedMcpSecretService('web', 1)
    const items = mcpCredentials([
      {
        id: 'web',
        name: 'web',
        transport: 'http',
        url: 'https://example.com',
        headerSecretRef: service
      },
      {
        id: 'cli',
        name: 'cli',
        transport: 'stdio',
        command: 'node',
        envSecretRefs: { TOKEN: 'foreign', OTHER: 'foreign' }
      }
    ])
    expect(items).toEqual([
      { service, account: 'header' },
      { service: mcpSecretService('cli'), account: 'env:TOKEN' },
      { service: mcpSecretService('cli'), account: 'env:OTHER' }
    ])
    expect(
      unusedCredentials(items, [items[0], items[2], { service: 'other', account: 'env:TOKEN' }])
    ).toEqual([items[1]])
  })
})

describe('unfrozenAccountId', () => {
  const now = Date.parse('2026-11-16T12:00:00Z')
  function frozenSpace(): { state: ReturnType<typeof defaultState>; space: Space } {
    const state = defaultState()
    const space = state.spaces[0]
    space.identity = { ...EMPTY_IDENTITY, claudeAccountIds: ['a', 'b'] }
    state.aiAccounts = ['a', 'b'].map((id) => ({
      id,
      vendor: 'claude' as const,
      label: id.toUpperCase(),
      configDir: `/${id}`,
      email: null,
      createdAt: ''
    }))
    state.aiAccounts[0].freeze = { spaceId: space.id, until: null }
    return { state, space }
  }

  it('starts an unrequested session on the first account that is not frozen', () => {
    const { state, space } = frozenSpace()
    expect(unfrozenAccountId(state, space.id, space.identity, 'claude', undefined, now)).toBe('b')
  })

  it('refuses a frozen account and a space whose accounts are all frozen', () => {
    const { state, space } = frozenSpace()
    expect(() => unfrozenAccountId(state, space.id, space.identity, 'claude', 'a', now)).toThrow(
      'A is frozen'
    )
    state.aiAccounts[1].freeze = { spaceId: null, until: null }
    expect(() =>
      unfrozenAccountId(state, space.id, space.identity, 'claude', undefined, now)
    ).toThrow('Every Claude account')
  })

  it('leaves a freeze in another space and the default login alone', () => {
    const { state, space } = frozenSpace()
    state.aiAccounts[0].freeze = { spaceId: 'elsewhere', until: null }
    expect(unfrozenAccountId(state, space.id, space.identity, 'claude', undefined, now)).toBe('a')
    expect(unfrozenAccountId(state, space.id, space.identity, 'claude', null, now)).toBeNull()
  })
})
