import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  isLegacyState,
  migrateMcpState,
  planMcpMigration,
  type LegacyState,
  type MigrationKeychain
} from '../../src/main/mcp-migration'
import { defaultState, parseState, StateStore } from '../../src/main/store'
import { resolveMcpServers } from '../../src/shared/mcp-assignment'
import type {
  AppState,
  HttpMcpServer,
  McpServerConfig,
  StdioMcpServer
} from '../../src/shared/types'
import { t } from '../../src/renderer/src/strings/t'

const SPACES = ['a', 'b', 'c'] as const

function http(id: string, scopeId: string, name = 'github'): HttpMcpServer {
  return {
    id,
    name,
    transport: 'http',
    url: 'https://mcp.github.test/mcp',
    headerName: 'Authorization',
    headerSecretRef: `molylab:mcp:${scopeId}:${id}`
  }
}

function stdio(id: string, scopeId: string, name: string, revision?: number): StdioMcpServer {
  const ref = `molylab:mcp:${scopeId}:${id}${revision === undefined ? '' : `:${revision}`}`
  return {
    id,
    name,
    transport: 'stdio',
    command: name,
    args: ['--stdio'],
    envSecretRefs: { TOKEN: ref },
    ...(revision !== undefined && { revision })
  }
}

function project(id: string, spaceId: string, servers?: McpServerConfig[] | null): object {
  return {
    id,
    spaceId,
    name: id,
    slug: id,
    repoPath: `/repos/${id}`,
    overrides: servers === undefined ? {} : { mcpServers: servers }
  }
}

// A state file as the previous version wrote it: servers inside each space and project.
function legacyState(
  spaceServers: Record<(typeof SPACES)[number], McpServerConfig[]>,
  projects: object[]
): LegacyState {
  const base = defaultState()
  const raw: Record<string, unknown> = {
    ...structuredClone(base),
    version: 1,
    spaces: SPACES.map((id, index) => {
      const space: Record<string, unknown> = {
        ...structuredClone(base.spaces[0]),
        id,
        name: id,
        slug: id,
        hidden: index === 0,
        mcpServers: spaceServers[id]
      }
      delete space['mcpServerIds']
      return space
    }),
    projects
  }
  delete raw['mcpServers']
  if (!isLegacyState(raw)) throw new Error('Not a state of the previous version')
  return raw
}

// The secrets the previous version kept, per scope-keyed item.
const OLD_SECRETS: Record<string, string> = {
  'molylab:mcp:a:gh|header': 'gh-shared',
  'molylab:mcp:b:gh-b|header': 'gh-shared',
  'molylab:mcp:c:gh|header': 'gh-other',
  'molylab:mcp:pa1:gh-p|header': 'gh-project',
  'molylab:mcp:pb1:gh-pb|header': 'gh-shared',
  'molylab:mcp:a:sentry:2|env:TOKEN': 'sentry-1',
  'molylab:mcp:b:files|env:TOKEN': 'files-1',
  'molylab:mcp:pa2:files-p|env:TOKEN': 'files-1'
}

function scenario(): LegacyState {
  return legacyState(
    {
      a: [http('gh', 'a'), stdio('sentry', 'a', 'sentry', 2)],
      b: [http('gh-b', 'b'), stdio('files', 'b', 'files')],
      c: [http('gh', 'c')]
    },
    [
      // Replaces its space's github with another key.
      project('pa1', 'a', [http('gh-p', 'pa1')]),
      // Adds a server identical to one in space b.
      project('pa2', 'a', [stdio('files-p', 'pa2', 'files')]),
      // Repeats its space's github exactly.
      project('pb1', 'b', [http('gh-pb', 'pb1')]),
      project('pc', 'c', null),
      project('pa3', 'a')
    ]
  )
}

function counter(): () => string {
  let next = 0
  return () => `new-${(next += 1)}`
}

const readOld = ({ service, account }: { service: string; account: string }): string | null =>
  OLD_SECRETS[`${service}|${account}`] ?? null

function migrated(state: Record<string, unknown>): AppState {
  const parsed = parseState(JSON.stringify(state))
  if (!parsed) throw new Error('The migrated state does not load')
  return parsed
}

// Everything an agent receives from one server, secret values included, except its name.
function received(
  server: McpServerConfig,
  secretOf: (service: string, account: string) => string | null
): string {
  return JSON.stringify(
    server.transport === 'http'
      ? {
          url: server.url,
          headerName: server.headerName,
          header: server.headerSecretRef ? secretOf(server.headerSecretRef, 'header') : null
        }
      : {
          command: server.command,
          args: server.args,
          env: Object.fromEntries(
            Object.entries(server.envSecretRefs ?? {}).map(([name, ref]) => [
              name,
              secretOf(ref, `env:${name}`)
            ])
          )
        }
  )
}

// What the previous version gave a project's agents: its space's servers, a project server
// replacing the space one of the same name.
function legacyResolve(legacy: LegacyState, projectId: string): McpServerConfig[] {
  const owner = legacy.projects.find(({ id }) => id === projectId)
  const space = legacy.spaces.find(({ id }) => id === owner?.spaceId)
  const byName = new Map((space?.mcpServers ?? []).map((server) => [server.name, server]))
  for (const server of owner?.overrides?.mcpServers ?? []) byName.set(server.name, server)
  return [...byName.values()]
}

describe('planMcpMigration', () => {
  it('moves every server to one list, merges identical ones and numbers clashing names', () => {
    const state = migrated(planMcpMigration(scenario(), readOld, counter()).state)
    expect(state.version).toBe(2)
    expect(state.mcpServers.map(({ id, name }) => [id, name])).toEqual([
      ['gh', 'github'],
      ['sentry', 'sentry'],
      ['files', 'files'],
      ['new-1', 'github-2'],
      ['gh-p', 'github-3']
    ])
    expect(state.mcpServers.slice(0, 2)).toEqual([
      {
        id: 'gh',
        name: 'github',
        transport: 'http',
        url: 'https://mcp.github.test/mcp',
        headerName: 'Authorization',
        headerSecretRef: 'molylab:mcp-server:gh'
      },
      {
        id: 'sentry',
        name: 'sentry',
        transport: 'stdio',
        command: 'sentry',
        args: ['--stdio'],
        envSecretRefs: { TOKEN: 'molylab:mcp-server:sentry' }
      }
    ])
  })

  it('assigns each server where it was and keeps project replacements and additions', () => {
    const state = migrated(planMcpMigration(scenario(), readOld, counter()).state)
    expect(state.spaces.map(({ id, mcpServerIds }) => [id, mcpServerIds])).toEqual([
      ['a', ['gh', 'sentry']],
      ['b', ['gh', 'files']],
      ['c', ['new-1']]
    ])
    expect(state.spaces.every((space) => !('mcpServers' in space))).toBe(true)
    expect(Object.fromEntries(state.projects.map(({ id, overrides }) => [id, overrides]))).toEqual({
      pa1: { mcpOverlay: { enabled: ['gh-p'], disabled: ['gh'] } },
      pa2: { mcpOverlay: { enabled: ['files'], disabled: [] } },
      pb1: {},
      pc: {},
      pa3: {}
    })
  })

  it('every project’s agents get exactly what they got before, secrets included', () => {
    const legacy = scenario()
    const plan = planMcpMigration(legacy, readOld, counter())
    const written = new Map(
      plan.writes.map((item) => [`${item.service}|${item.account}`, item.value])
    )
    const state = migrated(plan.state)
    for (const owner of state.projects) {
      const space = state.spaces.find(({ id }) => id === owner.spaceId)
      if (!space) throw new Error(`No space ${owner.spaceId}`)
      const before = legacyResolve(legacy, owner.id).map((server) =>
        received(server, (service, account) => readOld({ service, account }))
      )
      const after = resolveMcpServers(state.mcpServers, space, owner).map((server) =>
        received(server, (service, account) => written.get(`${service}|${account}`) ?? null)
      )
      expect(after.toSorted()).toEqual(before.toSorted())
    }
  })

  it('copies each secret to its server-keyed item once and retires every scope-keyed item', () => {
    const { writes, retired } = planMcpMigration(scenario(), readOld, counter())
    expect(writes).toEqual([
      { service: 'molylab:mcp-server:gh', account: 'header', value: 'gh-shared' },
      { service: 'molylab:mcp-server:sentry', account: 'env:TOKEN', value: 'sentry-1' },
      { service: 'molylab:mcp-server:files', account: 'env:TOKEN', value: 'files-1' },
      { service: 'molylab:mcp-server:new-1', account: 'header', value: 'gh-other' },
      { service: 'molylab:mcp-server:gh-p', account: 'header', value: 'gh-project' }
    ])
    expect(retired.map(({ service, account }) => `${service}|${account}`).toSorted()).toEqual(
      Object.keys(OLD_SECRETS).toSorted()
    )
  })

  it('keeps servers apart on any difference and merges them only when everything matches', () => {
    const variants: McpServerConfig[] = [
      { ...http('url', 'p0'), url: 'https://other.test/mcp' },
      { ...http('header', 'p1'), headerName: 'X-Api-Key' },
      { ...stdio('args', 'p2', 'github'), args: ['--other'] },
      { ...stdio('env', 'p3', 'github'), envSecretRefs: { OTHER: 'molylab:mcp:p3:env' } },
      { ...stdio('same', 'p4', 'github'), args: ['--other'] }
    ]
    const legacy = legacyState(
      { a: [http('gh', 'a')], b: [http('same', 'b')], c: [] },
      variants.map((server, index) => project(`p${index}`, 'c', [server]))
    )
    const { state } = planMcpMigration(legacy, () => 'same-value', counter())
    expect(migrated(state).mcpServers.map(({ name }) => name)).toEqual([
      'github',
      'github-2',
      'github-3',
      'github-4',
      'github-5'
    ])
  })

  it('a missing secret stays missing and is not written', () => {
    const legacy = legacyState({ a: [http('gh', 'a')], b: [http('gh-b', 'b')], c: [] }, [])
    const { state, writes } = planMcpMigration(legacy, () => null, counter())
    expect(migrated(state).mcpServers.map(({ id }) => id)).toEqual(['gh'])
    expect(migrated(state).spaces.map(({ mcpServerIds }) => mcpServerIds)).toEqual([
      ['gh'],
      ['gh'],
      []
    ])
    expect(writes).toEqual([])
  })

  it('a numbered name skips names already in use and stays within 40 characters', () => {
    const long = 'x'.repeat(40)
    const legacy = legacyState(
      {
        a: [http('one', 'a'), http('taken', 'a', 'github-2'), http('long', 'a', long)],
        b: [http('two', 'b'), http('long-b', 'b', long)],
        c: []
      },
      []
    )
    const { state } = planMcpMigration(legacy, (item) => item.service, counter())
    expect(migrated(state).mcpServers.map(({ name }) => name)).toEqual([
      'github',
      'github-2',
      long,
      'github-3',
      `${'x'.repeat(38)}-2`
    ])
  })
})

describe('migrateMcpState', () => {
  let dir: string
  let filePath: string
  let items: Map<string, string>
  const keychain = {
    read: vi.fn<MigrationKeychain['read']>(),
    write: vi.fn<MigrationKeychain['write']>(),
    remove: vi.fn<MigrationKeychain['remove']>()
  }

  beforeEach(() => {
    vi.resetAllMocks()
    dir = mkdtempSync(join(tmpdir(), 'mcp-migration-'))
    filePath = join(dir, 'state.json')
    items = new Map(Object.entries(OLD_SECRETS))
    keychain.read.mockImplementation(
      async (service, account) => items.get(`${service}|${account}`) ?? null
    )
    keychain.write.mockImplementation(async (service, account, value) => {
      items.set(`${service}|${account}`, value)
    })
    keychain.remove.mockImplementation(async (service, account) => {
      items.delete(`${service}|${account}`)
    })
    writeFileSync(filePath, JSON.stringify(scenario(), null, 2))
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  const version = (): unknown => JSON.parse(readFileSync(filePath, 'utf8')).version

  it('a state saved by the previous version loads with every server, assignment and secret', async () => {
    expect(await migrateMcpState(filePath, keychain, counter())).toBe(true)
    const store = new StateStore(filePath)
    expect(store.recoveredFrom).toBeNull()
    const state = store.get()
    expect(state.mcpServers.map(({ name }) => name)).toEqual([
      'github',
      'sentry',
      'files',
      'github-2',
      'github-3'
    ])
    expect(state.spaces.map(({ mcpServerIds }) => mcpServerIds)).toEqual([
      ['gh', 'sentry'],
      ['gh', 'files'],
      ['new-1']
    ])
    expect(state.projects.map(({ overrides }) => overrides.mcpOverlay ?? null)).toEqual([
      { enabled: ['gh-p'], disabled: ['gh'] },
      { enabled: ['files'], disabled: [] },
      null,
      null,
      null
    ])
    expect(Object.fromEntries(items)).toEqual({
      'molylab:mcp-server:gh|header': 'gh-shared',
      'molylab:mcp-server:sentry|env:TOKEN': 'sentry-1',
      'molylab:mcp-server:files|env:TOKEN': 'files-1',
      'molylab:mcp-server:new-1|header': 'gh-other',
      'molylab:mcp-server:gh-p|header': 'gh-project'
    })
    expect(readFileSync(filePath, 'utf8')).not.toMatch(/gh-shared|gh-other|gh-project|sentry-1/)
    await store.flush()
  })

  it('writes every new item before the state and deletes old items only after it', async () => {
    const order: string[] = []
    keychain.write.mockImplementation(async () => {
      order.push(`write v${String(version())}`)
    })
    keychain.remove.mockImplementation(async () => {
      order.push(`remove v${String(version())}`)
    })
    await migrateMcpState(filePath, keychain, counter())
    expect(order).toEqual([...Array(5).fill('write v1'), ...Array(8).fill('remove v2')])
  })

  it('runs once: a migrated state is left alone', async () => {
    await migrateMcpState(filePath, keychain, counter())
    const contents = readFileSync(filePath, 'utf8')
    vi.clearAllMocks()
    expect(await migrateMcpState(filePath, keychain, counter())).toBe(true)
    expect(readFileSync(filePath, 'utf8')).toBe(contents)
    expect(keychain.read).not.toHaveBeenCalled()
    expect(keychain.write).not.toHaveBeenCalled()
    expect(keychain.remove).not.toHaveBeenCalled()
  })

  it.each(['read', 'write', 'pending', 'state'] as const)(
    'a failed %s changes nothing and the next start retries',
    async (step) => {
      const contents = readFileSync(filePath, 'utf8')
      if (step === 'read') keychain.read.mockRejectedValueOnce(new Error('Keychain is locked'))
      if (step === 'write')
        keychain.write
          .mockImplementationOnce(async (service, account, value) => {
            items.set(`${service}|${account}`, value)
          })
          .mockRejectedValueOnce(new Error('Keychain is locked'))
      if (step === 'state') mkdirSync(`${filePath}.tmp`)
      if (step === 'pending') mkdirSync(join(dir, 'mcp-secrets-retired.json.tmp'))
      const failure = await migrateMcpState(filePath, keychain, counter()).catch(
        (error: unknown) => error
      )
      expect(failure).toBeInstanceOf(Error)
      expect((failure as Error).message).toBe(
        t(
          step === 'state' || step === 'pending'
            ? 'errors.mcp.migrationSaveFailed'
            : 'errors.mcp.migrationFailed'
        )
      )
      expect(existsSync(join(dir, 'mcp-secrets-retired.json'))).toBe(false)
      expect(readFileSync(filePath, 'utf8')).toBe(contents)
      expect(Object.fromEntries(items)).toEqual(OLD_SECRETS)
      if (step === 'state') rmSync(`${filePath}.tmp`, { recursive: true })
      if (step === 'pending') rmSync(join(dir, 'mcp-secrets-retired.json.tmp'), { recursive: true })
      expect(await migrateMcpState(filePath, keychain, counter())).toBe(true)
      const store = new StateStore(filePath)
      expect(store.get().mcpServers).toHaveLength(5)
      await store.flush()
    }
  )

  it('reports old items it could not delete after the state moved', async () => {
    keychain.remove.mockRejectedValueOnce(new Error('Keychain is locked'))
    expect(await migrateMcpState(filePath, keychain, counter())).toBe(false)
    expect(keychain.remove).toHaveBeenCalledTimes(8)
    expect(version()).toBe(2)
    const pending = join(dir, 'mcp-secrets-retired.json')
    const contents = readFileSync(pending, 'utf8')
    expect(JSON.parse(contents)).toEqual(planMcpMigration(scenario(), readOld, counter()).retired)
    for (const value of Object.values(OLD_SECRETS)) expect(contents).not.toContain(value)
    vi.clearAllMocks()
    expect(await migrateMcpState(filePath, keychain, counter())).toBe(true)
    expect(existsSync(pending)).toBe(false)
    expect(keychain.read).not.toHaveBeenCalled()
    expect(keychain.write).not.toHaveBeenCalled()
    expect([...items.keys()].every((key) => key.startsWith('molylab:mcp-server:'))).toBe(true)
  })

  it('finishes pending deletions after a crash following the state write', async () => {
    const plan = planMcpMigration(scenario(), readOld, counter())
    writeFileSync(filePath, JSON.stringify(plan.state))
    const pending = join(dir, 'mcp-secrets-retired.json')
    writeFileSync(pending, JSON.stringify(plan.retired))
    expect(await migrateMcpState(filePath, keychain)).toBe(true)
    expect(items.size).toBe(0)
    expect(existsSync(pending)).toBe(false)
    expect(keychain.read).not.toHaveBeenCalled()
    expect(keychain.write).not.toHaveBeenCalled()
  })

  it.each(['{oops', '{}', '[{}]', '[{"service":"old","account":"header","value":"unexpected"}]'])(
    'keeps an invalid pending list for a later start: %s',
    async (contents) => {
      writeFileSync(filePath, JSON.stringify(defaultState()))
      const pending = join(dir, 'mcp-secrets-retired.json')
      writeFileSync(pending, contents)
      expect(await migrateMcpState(filePath, keychain)).toBe(false)
      expect(readFileSync(pending, 'utf8')).toBe(contents)
      expect(keychain.remove).not.toHaveBeenCalled()
    }
  )

  it('leaves a missing or unreadable file to the store', async () => {
    rmSync(filePath)
    expect(await migrateMcpState(filePath, keychain)).toBe(true)
    writeFileSync(filePath, '{oops')
    expect(await migrateMcpState(filePath, keychain)).toBe(true)
    expect(readFileSync(filePath, 'utf8')).toBe('{oops')
    expect(keychain.read).not.toHaveBeenCalled()
  })
})
