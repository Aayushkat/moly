import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { McpChanges } from '../../src/main/mcp-changes'
import { importMcpServers } from '../../src/main/mcp-import/apply'
import { scanMcpImports } from '../../src/main/mcp-import/scan'
import { StateStore } from '../../src/main/store'
import { en } from '../../src/renderer/src/strings/en'

const keychain = vi.hoisted(() => new Map<string, string>())
vi.mock('../../src/main/secrets/owned', () => ({
  writeSecret: async (service: string, account: string, value: string) => {
    if (value === 'keychain-refuses') throw new Error('Keychain did not answer')
    keychain.set(`${service}|${account}`, value)
  },
  readSecret: async (service: string, account: string) =>
    keychain.get(`${service}|${account}`) ?? null,
  deleteSecret: async (service: string, account: string) => {
    keychain.delete(`${service}|${account}`)
  }
}))

const SECRET = 'hunter2-not-a-real-secret'
const dirs: string[] = []

afterEach(() => {
  vi.unstubAllEnvs()
  keychain.clear()
  dirs.splice(0).forEach((dir) => rmSync(dir, { recursive: true, force: true }))
})

it('imports new servers from both formats with values only in the Keychain and skips stale or taken rows', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'mcp-import-'))
  dirs.push(dir)
  const home = join(dir, 'home')
  const codex = join(dir, 'codex')
  const repo = join(dir, 'repo')
  const account = join(dir, 'account')
  for (const folder of [home, codex, repo, account]) mkdirSync(folder)
  vi.stubEnv('MOLY_REAL_HOME', home)
  vi.stubEnv('MOLY_CODEX_BASE', codex)
  const claudeJson = join(home, '.claude.json')
  const codexToml = join(codex, 'config.toml')
  const claudeText = JSON.stringify({
    mcpServers: {
      docs: { type: 'http', url: 'https://docs.example.com/mcp', headers: { 'X-Key': SECRET } },
      stream: { type: 'sse', url: 'https://stream.example.com' }
    },
    projects: {
      [repo]: { mcpServers: { files: { command: 'npx', args: ['files'], env: { TOKEN: '' } } } }
    }
  })
  writeFileSync(claudeJson, claudeText)
  const mcpJson = join(repo, '.mcp.json')
  writeFileSync(mcpJson, JSON.stringify({ mcpServers: { local: { command: ' node ' } } }))
  const accountToml = join(account, 'config.toml')
  writeFileSync(accountToml, '[mcp_servers')
  const codexServers = (searchArgs: string): string => `
[mcp_servers.search]
command = "npx"
args = [${searchArgs}]
env = { SEARCH_KEY = "${SECRET}" }
env_vars = ["REGION"]

[mcp_servers.remote]
url = "https://remote.example.com/mcp"
bearer_token_env_var = "REMOTE_TOKEN"

[mcp_servers.docs]
url = "https://other.example.com/mcp"
`
  writeFileSync(codexToml, codexServers('"search"'))

  const store = new StateStore(join(dir, 'state.json'))
  const spaceId = store.get().spaces[0].id
  store.update((state) => {
    state.projects.push({
      id: 'p',
      name: 'Project',
      slug: 'project',
      repoPath: repo,
      spaceId,
      secrets: [],
      overrides: {}
    })
    state.aiAccounts.push({
      id: 'a',
      vendor: 'codex',
      label: 'Codex',
      configDir: account,
      email: null,
      createdAt: '2026-12-19T00:00:00.000Z'
    })
  })

  const scan = await scanMcpImports(store.get())
  expect(JSON.stringify(scan)).not.toContain(SECRET)
  expect(scan.unreadable).toEqual([{ file: accountToml, reason: en.errors.mcp.importUnreadable }])
  expect(scan.rows.map(({ name, file, status }) => [name, file, status])).toEqual([
    ['docs', '~/.claude.json', 'new'],
    ['stream', '~/.claude.json', 'refused'],
    ['files', '~/.claude.json', 'new'],
    ['local', mcpJson, 'new'],
    ['search', codexToml, 'new'],
    ['remote', codexToml, 'new'],
    ['docs', codexToml, 'new']
  ])
  expect(scan.rows[2].project).toBe(repo)
  expect(scan.rows[3].project).toBe(repo)
  expect(scan.rows[1].reason).toBe(en.errors.mcp.importSse)
  expect(scan.rows.map(({ detail, values }) => [detail, values])).toEqual([
    ['https://docs.example.com/mcp', { copied: ['X-Key'], missing: [], variables: [] }],
    [null, null],
    ['npx files', { copied: [], missing: ['TOKEN'], variables: [] }],
    ['node', { copied: [], missing: [], variables: [] }],
    ['npx search', { copied: ['SEARCH_KEY'], missing: ['REGION'], variables: [] }],
    [
      'https://remote.example.com/mcp',
      { copied: [], missing: ['Authorization'], variables: ['REMOTE_TOKEN'] }
    ],
    ['https://other.example.com/mcp', { copied: [], missing: [], variables: [] }]
  ])

  writeFileSync(codexToml, codexServers('"search", "--changed"'))
  const keys = scan.rows.map(({ key }) => key)
  let skipped: Awaited<ReturnType<typeof importMcpServers>> = []
  const state = await new McpChanges({ store, refreshIdentities: () => {} }).change(
    async (draft, write) => {
      skipped = await importMcpServers(draft, keys, spaceId, write)
    }
  )

  expect(skipped).toEqual([
    { key: keys[1], reason: en.errors.mcp.importSse },
    { key: keys[4], reason: en.errors.mcp.importChanged },
    { key: keys[6], reason: en.errors.mcp.importNameTaken.replace('{name}', 'docs') }
  ])
  const servers = Object.fromEntries(state.mcpServers.map((server) => [server.name, server]))
  const { docs, files, local, remote } = servers
  expect(Object.keys(servers)).toEqual(['docs', 'files', 'local', 'remote'])
  expect(docs).toMatchObject({ transport: 'http', url: 'https://docs.example.com/mcp' })
  expect(files).toMatchObject({ transport: 'stdio', command: 'npx', args: ['files'] })
  expect(remote).toMatchObject({ transport: 'http', headerName: 'Authorization' })
  expect(state.spaces[0].mcpServerIds).toEqual([docs.id, files.id, local.id, remote.id])
  expect(JSON.stringify(state)).not.toContain(SECRET)
  expect([...keychain.values()]).toEqual([SECRET])

  // Missing values stay as references without a Keychain item.
  expect(files).toMatchObject({ envSecretRefs: { TOKEN: `molylab:mcp-server:${files.id}:0` } })
  expect(remote).toMatchObject({ headerSecretRef: `molylab:mcp-server:${remote.id}:0` })
  expect(keychain.has(`molylab:mcp-server:${files.id}:0|env:TOKEN`)).toBe(false)

  const rescan = await scanMcpImports(state)
  expect(rescan.rows.map(({ name, status }) => [name, status])).toEqual([
    ['docs', 'added'],
    ['stream', 'refused'],
    ['files', 'added'],
    ['local', 'added'],
    ['search', 'new'],
    ['remote', 'added'],
    ['docs', 'refused']
  ])
  expect(readFileSync(claudeJson, 'utf8')).toBe(claudeText)
})

it('rolls back every server and Keychain item when one save fails, and refuses an unknown space', async () => {
  const home = mkdtempSync(join(tmpdir(), 'mcp-import-'))
  dirs.push(home)
  vi.stubEnv('MOLY_REAL_HOME', home)
  vi.stubEnv('MOLY_CODEX_BASE', join(home, 'codex'))
  const header = (value: string): Record<string, unknown> => ({
    type: 'http',
    url: `https://${value}.example.com/mcp`,
    headers: { 'X-Key': value }
  })
  writeFileSync(
    join(home, '.claude.json'),
    JSON.stringify({ mcpServers: { a: header(SECRET), b: header('keychain-refuses') } })
  )
  const store = new StateStore(join(home, 'state.json'))
  const spaceId = store.get().spaces[0].id
  const keys = (await scanMcpImports(store.get())).rows.map(({ key }) => key)
  const mcp = new McpChanges({ store, refreshIdentities: () => {} })

  await expect(
    mcp.change((draft, write) => importMcpServers(draft, keys, 'gone', write))
  ).rejects.toThrow('Unknown space gone')
  await expect(
    mcp.change((draft, write) => importMcpServers(draft, keys, spaceId, write))
  ).rejects.toThrow('Keychain did not answer')
  expect(store.get().mcpServers).toEqual([])
  expect(store.get().spaces[0].mcpServerIds).toEqual([])
  expect(keychain.size).toBe(0)
})
