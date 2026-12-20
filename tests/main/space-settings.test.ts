import { join } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { defaultState } from '../../src/main/store'
import {
  assignMcpServer,
  removeMcpServer,
  saveMcpServer,
  validateIdentity
} from '../../src/main/space-settings'
import { EMPTY_IDENTITY, type AppState, type SpaceIdentity } from '../../src/shared/types'
import { t } from '../../src/renderer/src/strings/t'

const file = (): { isFile(): boolean } => ({ isFile: () => true })
const missing = (): undefined => undefined
const folder = (): { isFile(): boolean } => ({ isFile: () => false })

let state: AppState
const write = vi.fn<(service: string, account: string, value: string) => Promise<void>>()
const http = { name: 'linear', transport: 'http', url: 'https://mcp.example.test/mcp' } as const
const stdio = { name: 'tools', transport: 'stdio', command: 'node' } as const
const scope = { spaceId: 'space' }

beforeEach(() => {
  state = defaultState()
  state.spaces[0].id = scope.spaceId
  state.projects.push({
    id: 'project',
    spaceId: 'space',
    name: 'Repo',
    slug: 'repo',
    repoPath: '/repo',
    secrets: [],
    overrides: {}
  })
  state.aiAccounts = (['claude', 'codex', 'grok'] as const).map((vendor) => ({
    id: vendor,
    vendor,
    label: vendor,
    configDir: `/accounts/${vendor}`,
    email: null,
    createdAt: '2026-01-01'
  }))
  state.githubAccounts = [
    { id: 'github', login: 'user', ghConfigDir: '/accounts/github', createdAt: '2026-01-01' }
  ]
  write.mockReset().mockResolvedValue(undefined)
})

describe('validateIdentity', () => {
  it('accepts a partial identity and valid accounts, email and private key', () => {
    expect(() => validateIdentity(state, {}, '/home/me', missing)).not.toThrow()
    expect(() =>
      validateIdentity(state, state.spaces[0].identity, '/home/me', missing)
    ).not.toThrow()
    expect(() =>
      validateIdentity(
        state,
        {
          claudeAccountIds: ['claude'],
          codexAccountIds: ['codex'],
          grokAccountId: 'grok',
          githubAccountId: 'github',
          commitName: 'User',
          commitEmail: 'user@example.test',
          sshKeyPath: '/keys/private'
        },
        '/home/me',
        (path) => (path === '/keys/private' ? file() : undefined)
      )
    ).not.toThrow()
  })

  it.each<[Partial<SpaceIdentity>, string]>([
    [{ claudeAccountIds: ['codex'] }, 'Unknown Claude account: codex'],
    [{ claudeAccountIds: ['claude', 'gone'] }, 'Unknown Claude account: gone'],
    [{ codexAccountIds: ['claude'] }, 'Unknown Codex account: claude'],
    [{ codexAccountIds: ['gone'] }, 'Unknown Codex account: gone'],
    [{ grokAccountId: 'claude' }, 'Unknown Grok account: claude'],
    [{ githubAccountId: 'gone' }, 'Unknown GitHub account: gone'],
    [{ commitName: ' \t ' }, 'Commit name must contain a character Git can keep'],
    [{ commitEmail: '@' }, 'Commit email looks wrong'],
    [{ commitEmail: ' @example.test' }, 'Commit email looks wrong'],
    [{ commitEmail: 'user@' }, 'Commit email looks wrong'],
    [{ commitEmail: 'wrong' }, 'Commit email looks wrong'],
    [{ sshKeyPath: '/keys/private.pub' }, 'Pick the private key, not the .pub file']
  ])('rejects invalid identity %j', (identity, message) => {
    expect(() => validateIdentity(state, identity, '/home/me', file)).toThrow(message)
  })

  it('a relative key path is rejected with SSH key not found', () => {
    expect(() => validateIdentity(state, { sshKeyPath: 'keys/private' }, '/home/me', file)).toThrow(
      'SSH key not found: keys/private'
    )
  })

  it('rejects a missing private key', () => {
    expect(() =>
      validateIdentity(state, { sshKeyPath: '/keys/missing' }, '/home/me', missing)
    ).toThrow('SSH key not found: /keys/missing')
  })
})

describe('saveMcpServer', () => {
  it('writes the full header secret before storing only its reference', async () => {
    write.mockImplementation(async () => {
      expect(state.mcpServers).toEqual([])
    })
    const server = await saveMcpServer(
      state,
      { ...http, headerName: 'X-Api-Key' },
      { header: 'Bearer tok-1' },
      write
    )
    expect(server.id).toMatch(/^[0-9a-f-]{36}$/)
    if (server.transport !== 'http') throw new Error('Expected HTTP')
    const service = server.headerSecretRef
    expect(write).toHaveBeenCalledExactlyOnceWith(service, 'header', 'Bearer tok-1')
    expect(server).toEqual({
      ...http,
      id: server.id,
      revision: 1,
      headerName: 'X-Api-Key',
      headerSecretRef: service
    })
    expect(state.mcpServers).toEqual([server])
    expect(JSON.stringify(state)).not.toContain('tok-1')
  })

  it('stores env secrets under the server id', async () => {
    const server = await saveMcpServer(
      state,
      { name: 'tools', transport: 'stdio', command: 'node', args: ['server.js'] },
      { env: { TOKEN: 'tok-1', OTHER: 'tok-2', EMPTY: '' } },
      write
    )
    if (server.transport !== 'stdio') throw new Error('Expected stdio')
    const service = server.envSecretRefs?.TOKEN
    expect(write.mock.calls).toEqual([
      [service, 'env:TOKEN', 'tok-1'],
      [service, 'env:OTHER', 'tok-2']
    ])
    expect(service).toBe(`molylab:mcp-server:${server.id}:1`)
    expect(server.envSecretRefs).toEqual({ TOKEN: service, OTHER: service })
    expect(state.mcpServers).toEqual([server])
    expect(state.spaces[0].mcpServerIds).toEqual([])
    expect(state.projects[0].overrides).toEqual({})
    expect(JSON.stringify(state)).not.toContain('tok-')
  })

  it.each([http, stdio])(
    'keeps stored refs for blank and omitted secrets on edit: $transport',
    async (input) => {
      const original = await saveMcpServer(
        state,
        input,
        input.transport === 'http' ? { header: 'tok-1' } : { env: { TOKEN: 'tok-2' } },
        write
      )
      write.mockClear()
      const edited = await saveMcpServer(
        state,
        { ...input, id: original.id, name: 'renamed' },
        input.transport === 'http' ? { header: '' } : { env: { TOKEN: '' } },
        write
      )
      expect(edited).toEqual({ ...original, name: 'renamed' })
      await saveMcpServer(state, { ...input, id: original.id }, {}, write)
      expect(write).not.toHaveBeenCalled()
      expect(state.mcpServers).toHaveLength(1)
    }
  )

  it('updates an existing secret and retains other env refs', async () => {
    const original = await saveMcpServer(
      state,
      stdio,
      { env: { REPLACED: 'tok-1', TOKEN: 'tok-2' } },
      write
    )
    write.mockClear()
    const updated = await saveMcpServer(
      state,
      { ...stdio, id: original.id },
      { env: { REPLACED: 'tok-3' } },
      write
    )
    if (original.transport !== 'stdio' || updated.transport !== 'stdio')
      throw new Error('Expected stdio')
    expect(updated.envSecretRefs?.REPLACED).not.toBe(original.envSecretRefs?.REPLACED)
    expect(updated.revision).toBe(2)
    expect(write).toHaveBeenCalledExactlyOnceWith(
      updated.envSecretRefs?.REPLACED,
      'env:REPLACED',
      'tok-3'
    )
    expect(updated.envSecretRefs?.TOKEN).toEqual(original.envSecretRefs?.TOKEN)
  })

  it('rebuilds stored refs from its own server id on edit', async () => {
    state.mcpServers = [
      { ...http, id: 'header', headerSecretRef: 'molylab:mcp-server:other' },
      { ...stdio, id: 'env', envSecretRefs: { TOKEN: 'molylab:mcp:space:env' } }
    ]
    const header = await saveMcpServer(state, { ...http, id: 'header' }, {}, write)
    const env = await saveMcpServer(state, { ...stdio, id: 'env' }, {}, write)
    expect(header).toMatchObject({ headerSecretRef: 'molylab:mcp-server:header' })
    expect(env).toMatchObject({ envSecretRefs: { TOKEN: 'molylab:mcp-server:env' } })
    expect(write).not.toHaveBeenCalled()
  })

  it('drops stdio fields when switching to HTTP', async () => {
    const original = await saveMcpServer(
      state,
      { ...stdio, args: ['server.js'] },
      { env: { TOKEN: 'tok-1' } },
      write
    )
    const saved = await saveMcpServer(state, { ...http, id: original.id }, {}, write)
    expect(saved).toEqual({ ...http, id: original.id, revision: 1 })
  })

  it.each(['molylab', 'preview'])(
    'rejects reserved name %s before writing secrets',
    async (name) => {
      await expect(
        saveMcpServer(state, { ...http, name }, { header: 'tok-1' }, write)
      ).rejects.toThrow('molylab and preview are reserved MCP server names')
      expect(write).not.toHaveBeenCalled()
    }
  )

  it.each(['', 'a b', 'a.b', 'a'.repeat(41)])('rejects invalid name %j', async (name) => {
    await expect(saveMcpServer(state, { ...http, name }, {}, write)).rejects.toThrow(
      'MCP server name may use letters, digits, - and _'
    )
  })

  it('requires unique names in the list', async () => {
    await saveMcpServer(state, http, {}, write)
    await expect(saveMcpServer(state, http, {}, write)).rejects.toThrow(
      'MCP server name already exists: linear'
    )
  })

  it.each(['Bad Header', '', 'a'.repeat(65)])(
    'rejects invalid header name %j',
    async (headerName) => {
      await expect(saveMcpServer(state, { ...http, headerName }, {}, write)).rejects.toThrow(
        'MCP header name may use letters, digits and - (up to 64 characters)'
      )
    }
  )

  it.each(['https://example.test', 'http://127.0.0.1:3000/mcp', 'http://localhost/mcp'])(
    'accepts URL %s',
    async (url) => {
      await expect(saveMcpServer(state, { ...http, url }, {}, write)).resolves.toMatchObject({
        url
      })
    }
  )

  it.each([
    'http://example.test',
    'http://localhost.evil.test',
    'http://localhost@evil.test',
    'https://',
    'file:///tmp/mcp',
    'wrong',
    ''
  ])('rejects URL %s', async (url) => {
    await expect(saveMcpServer(state, { ...http, url }, {}, write)).rejects.toThrow(
      'MCP HTTP URL must use HTTPS or HTTP on 127.0.0.1 or localhost'
    )
  })

  it.each(['', '  '])('requires a stdio command: %j', async (command) => {
    await expect(
      saveMcpServer(state, { name: 'tools', transport: 'stdio', command }, {}, write)
    ).rejects.toThrow('MCP stdio server needs a command')
  })

  it('does not publish partial env refs if a later Keychain write fails', async () => {
    const before = structuredClone(state)
    write.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('Keychain is locked'))
    await expect(
      saveMcpServer(state, stdio, { env: { FIRST: 'tok-1', TOKEN: 'tok-2' } }, write)
    ).rejects.toThrow('Keychain is locked')
    expect(state).toEqual(before)
  })

  it('rejects invalid env names before writing any secret', async () => {
    await expect(
      saveMcpServer(state, stdio, { env: { TOKEN: 'tok-1', 'BAD-NAME': 'tok-2' } }, write)
    ).rejects.toThrow(
      'MCP environment variable names must use letters, digits and _, and cannot start with a digit'
    )
    expect(write).not.toHaveBeenCalled()
    expect(state.mcpServers).toEqual([])
  })

  it('stores only allowed config fields and refs produced by the main process', async () => {
    const input = {
      ...http,
      header: 'tok-1',
      headerSecretRef: 'foreign',
      envSecretRefs: { TOKEN: 'foreign' }
    }
    const saved = await saveMcpServer(state, input, {}, write)
    expect(saved).toEqual({ ...http, id: saved.id })
    expect(JSON.stringify(state)).not.toContain('tok-1')
    expect(JSON.stringify(state)).not.toContain('foreign')
  })

  it('rejects unknown server ids before writing', async () => {
    await expect(saveMcpServer(state, { ...http, id: 'gone' }, {}, write)).rejects.toThrow(
      'Unknown MCP server: gone'
    )
    expect(write).not.toHaveBeenCalled()
  })
})

describe('removeMcpServer', () => {
  it('removes the server from the list, every space and every project', async () => {
    const server = await saveMcpServer(state, http, { header: 'tok-1' }, write)
    const kept = await saveMcpServer(state, stdio, {}, write)
    state.spaces[0].mcpServerIds = [server.id, kept.id]
    state.projects[0].overrides.mcpOverlay = { enabled: [server.id], disabled: [kept.id] }
    state.projects.push({ ...state.projects[0], id: 'other' })
    state.projects[1].overrides = { mcpOverlay: { enabled: [], disabled: [server.id] } }
    removeMcpServer(state, server.id)
    expect(state.mcpServers).toEqual([kept])
    expect(state.spaces[0].mcpServerIds).toEqual([kept.id])
    expect(state.projects[0].overrides.mcpOverlay).toEqual({ enabled: [], disabled: [kept.id] })
    expect(state.projects[1].overrides).toEqual({})
  })

  it('rejects a server absent from the list', () => {
    expect(() => removeMcpServer(state, 'gone')).toThrow('Unknown MCP server: gone')
  })
})

describe('assignMcpServer', () => {
  let id: string
  beforeEach(async () => {
    id = (await saveMcpServer(state, http, {}, write)).id
  })

  it('switches a server on and off in a space', () => {
    assignMcpServer(state, scope, id, true)
    assignMcpServer(state, scope, id, true)
    expect(state.spaces[0].mcpServerIds).toEqual([id])
    assignMcpServer(state, scope, id, false)
    expect(state.spaces[0].mcpServerIds).toEqual([])
  })

  it('a project switches off an inherited server and on one its space does not use', async () => {
    const other = (await saveMcpServer(state, stdio, {}, write)).id
    state.spaces[0].mcpServerIds = [id]
    const project = { projectId: 'project' }
    assignMcpServer(state, project, id, false)
    assignMcpServer(state, project, other, true)
    expect(state.projects[0].overrides.mcpOverlay).toEqual({ enabled: [other], disabled: [id] })
    expect(state.spaces[0].mcpServerIds).toEqual([id])
  })

  it('a project switch that matches the space drops the project choice', () => {
    const project = { projectId: 'project' }
    assignMcpServer(state, project, id, true)
    assignMcpServer(state, project, id, false)
    expect(state.projects[0].overrides).toEqual({})
    state.spaces[0].mcpServerIds = [id]
    assignMcpServer(state, project, id, false)
    assignMcpServer(state, project, id, true)
    expect(state.projects[0].overrides).toEqual({})
  })

  it('rejects unknown servers, spaces and projects', () => {
    expect(() => assignMcpServer(state, scope, 'gone', true)).toThrow('Unknown MCP server: gone')
    expect(() => assignMcpServer(state, { spaceId: 'gone' }, id, true)).toThrow(
      'Unknown space gone'
    )
    expect(() => assignMcpServer(state, { projectId: 'gone' }, id, true)).toThrow(
      'Unknown project gone'
    )
  })
})

it('rejects a directory as an SSH private key', () => {
  expect(() => validateIdentity(state, { sshKeyPath: '/home/me' }, '/home/me', folder)).toThrow(
    'SSH key is not a file'
  )
})

it('expands a home-relative SSH key before checking and returning the identity', () => {
  const stat = vi.fn(file)
  const identity = { sshKeyPath: '~/.ssh/key' }
  expect(validateIdentity(state, identity, '/home/me', stat)).toEqual({
    sshKeyPath: join('/home/me', '.ssh/key')
  })
  expect(stat).toHaveBeenCalledWith(join('/home/me', '.ssh/key'))
  expect(identity.sshKeyPath).toBe('~/.ssh/key')
})

it('trims an MCP URL before storing it', async () => {
  const saved = await saveMcpServer(state, { ...http, url: ` \t${http.url}\n` }, {}, write)
  expect(saved).toMatchObject({ url: http.url })
  expect(state.mcpServers).toEqual([saved])
})

it.each(['/keys/${VAR}/key', '~/.ssh/${VAR}', '/keys/${', '/keys/\\${VAR}'])(
  'rejects SSH variable expansion in %s before checking the file',
  (sshKeyPath) => {
    const stat = vi.fn(file)
    expect(() => validateIdentity(state, { sshKeyPath }, '/home/me', stat)).toThrow(
      'SSH key paths with ${…} are not supported'
    )
    expect(stat).not.toHaveBeenCalled()
  }
)

it('accepts a literal dollar without an opening brace in an SSH key path', () => {
  const identity = { sshKeyPath: '/keys/$VAR' }
  expect(validateIdentity(state, identity, '/home/me', file)).toEqual(identity)
})

it.each(['.', '<>', '"', "'", ',', ':', ';', '\\', ' . < > \t', '\n.\r', '\x01.\x1f'])(
  'refuses a commit name git strips away: %j',
  (commitName) => {
    expect(() => validateIdentity(state, { commitName }, '/home/me', file)).toThrow(
      'Commit name must contain a character Git can keep'
    )
  }
)

it.each(['A', ' . Ada <> ', 'Павло', '李', 'a.b', '\u00a0'])(
  'keeps a usable commit name: %s',
  (commitName) => {
    expect(validateIdentity(state, { commitName }, '/home/me', file).commitName).toBe(commitName)
  }
)

it('trims a stdio command before storing it', async () => {
  expect(
    await saveMcpServer(state, { ...stdio, command: ' \t/usr/local/my server\n' }, {}, write)
  ).toMatchObject({ command: '/usr/local/my server' })
})

it('refuses a whitespace-only command without writing metadata or secrets', async () => {
  await expect(
    saveMcpServer(state, { ...stdio, command: ' \t\n' }, { env: { TOKEN: 'tok-1' } }, write)
  ).rejects.toThrow('MCP stdio server needs a command')
  expect(state.mcpServers).toEqual([])
  expect(write).not.toHaveBeenCalled()
})

it('accepts only existing Linear accounts in identity', () => {
  const state = defaultState()
  expect(() =>
    validateIdentity(state, { linearAccountId: 'missing' }, '/home', () => undefined)
  ).toThrow('Unknown Linear account')
  state.linearAccounts = [
    { id: 'linear', label: 'Work', email: 'operator@example.test', secretRef: 'ref', createdAt: '' }
  ]
  expect(validateIdentity(state, { linearAccountId: 'linear' }, '/home', () => undefined)).toEqual({
    linearAccountId: 'linear'
  })
})

it('accepts only existing Higgsfield connections in a space identity', async () => {
  const state = defaultState()
  expect(() =>
    validateIdentity(state, { higgsfieldAccountId: 'missing' }, '/home', () => undefined)
  ).toThrow(t('errors.identity.higgsfieldAccountUnknown'))
  state.higgsfieldAccounts = [{ id: 'h', label: 'Higgsfield', signedOut: false, createdAt: '' }]
  expect(validateIdentity(state, { higgsfieldAccountId: 'h' }, '/home', () => undefined)).toEqual({
    higgsfieldAccountId: 'h'
  })
  const { parsePayload } = await import('../../src/main/ipc-payload')
  const identity = { ...EMPTY_IDENTITY, higgsfieldAccountId: 'h' }
  expect(parsePayload('updateSpaceIdentity', ['space', identity])).toEqual(['space', identity])
})

it.each(['https://mcp.linear.app/mcp', 'https://mcp.higgsfield.ai/mcp'])(
  'rejects built-in host %s before writing secrets',
  async (url) => {
    await expect(
      saveMcpServer(state, { ...http, url }, { header: 'tok-1' }, write)
    ).rejects.toThrow(t('errors.mcp.builtInHost'))
    expect(write).not.toHaveBeenCalled()
    expect(state.mcpServers).toEqual([])
  }
)
