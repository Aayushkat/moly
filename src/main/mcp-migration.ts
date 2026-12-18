import { randomUUID } from 'node:crypto'
import { readFile, rm } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { isRecord } from '../shared/record'
import type { McpOverlay, McpServerConfig } from '../shared/types'
import { t } from '../renderer/src/strings/t'
import { unlessCode } from './errno'
import { mcpSecretRefs, mcpSecretService, type McpCredential } from './identity'
import { deleteSecret, readSecret, writeSecret } from './secrets/owned'
import { STATE_VERSION, validMcpServers, validStateShape, writeStateFile } from './store'
import { stamped } from './written-by'
import { MCP_NAME_MAX_LENGTH } from './space-settings'

// Version 1 kept MCP servers inside each space and project, with secrets keyed by that scope.
const LEGACY_VERSION = 1

type LegacySpace = Record<string, unknown> & { id: string; mcpServers?: McpServerConfig[] }
type LegacyProject = Record<string, unknown> & {
  id: string
  spaceId: string
  overrides?: Record<string, unknown> & { mcpServers?: McpServerConfig[] | null }
}
export type LegacyState = Record<string, unknown> & {
  version: typeof LEGACY_VERSION
  spaces: LegacySpace[]
  projects: LegacyProject[]
}

interface McpMigration {
  state: Record<string, unknown>
  writes: (McpCredential & { value: string })[]
  retired: McpCredential[]
}

function legacyRefOwned(scopeId: string, serverId: string, ref: string): boolean {
  const base = `molylab:mcp:${scopeId}:${serverId}`
  return ref === base || (ref.startsWith(`${base}:`) && /^\d+$/.test(ref.slice(base.length + 1)))
}

export function isLegacyState(value: unknown): value is LegacyState {
  if (!isRecord(value) || value['version'] !== LEGACY_VERSION || !validStateShape(value))
    return false
  const servers = (scopeId: string, list: unknown): boolean =>
    validMcpServers(list, (serverId, ref) => legacyRefOwned(scopeId, serverId, ref))
  const spaces: unknown = value['spaces']
  const projects: unknown = value['projects']
  return (
    Array.isArray(spaces) &&
    spaces.every(
      (space) =>
        isRecord(space) &&
        typeof space['id'] === 'string' &&
        (space['mcpServers'] === undefined || servers(space['id'], space['mcpServers']))
    ) &&
    Array.isArray(projects) &&
    projects.every((project) => {
      if (!isRecord(project) || typeof project['id'] !== 'string') return false
      const overrides = project['overrides']
      const list = isRecord(overrides) ? overrides['mcpServers'] : undefined
      return list === undefined || list === null || servers(project['id'], list)
    })
  )
}

function legacyMcpCredentials(state: LegacyState): McpCredential[] {
  return [
    ...state.spaces.flatMap((space) => space.mcpServers ?? []),
    ...state.projects.flatMap((project) => project.overrides?.mcpServers ?? [])
  ].flatMap(mcpSecretRefs)
}

interface Entry {
  server: McpServerConfig
  secrets: { account: string; value: string | null }[]
}

// Every field an agent receives, secret values included; equal keys are the same server.
function entryKey(
  server: McpServerConfig,
  secretOf: (item: McpCredential) => string | null
): string {
  const secrets = mcpSecretRefs(server)
    .map((item) => [item.account, secretOf(item)] as const)
    .sort(([a], [b]) => a.localeCompare(b))
  return JSON.stringify(
    server.transport === 'http'
      ? [server.name, 'http', server.url, server.headerName ?? null, secrets]
      : [server.name, 'stdio', server.command, server.args ?? [], secrets]
  )
}

function rekeyed(server: McpServerConfig, id: string): McpServerConfig {
  const service = mcpSecretService(id)
  if (server.transport === 'http') {
    const http: McpServerConfig = { id, name: server.name, transport: 'http', url: server.url }
    if (server.headerName !== undefined) http.headerName = server.headerName
    if (server.headerSecretRef) http.headerSecretRef = service
    return http
  }
  const stdio: McpServerConfig = {
    id,
    name: server.name,
    transport: 'stdio',
    command: server.command
  }
  if (server.args !== undefined) stdio.args = [...server.args]
  const names = Object.keys(server.envSecretRefs ?? {})
  if (names.length > 0)
    stdio.envSecretRefs = Object.fromEntries(names.map((name) => [name, service]))
  return stdio
}

// The first server keeps a clashing name; the rest get the lowest free number.
function uniqueNames(entries: Entry[]): void {
  const taken = new Set(entries.map(({ server }) => server.name))
  const kept = new Set<string>()
  for (const { server } of entries) {
    if (!kept.has(server.name)) {
      kept.add(server.name)
      continue
    }
    for (let number = 2; ; number += 1) {
      const suffix = `-${number}`
      const name = `${server.name.slice(0, MCP_NAME_MAX_LENGTH - suffix.length)}${suffix}`
      if (taken.has(name)) continue
      taken.add(name)
      kept.add(name)
      server.name = name
      break
    }
  }
}

// What every agent gets stays the same: a project's server replaced the space's server of the
// same name, so the project switches the space's one off and its own one on.
export function planMcpMigration(
  legacy: LegacyState,
  secretOf: (item: McpCredential) => string | null,
  newId: () => string = randomUUID
): McpMigration {
  const entries = new Map<string, Entry>()
  const usedIds = new Set<string>()
  const entryOf = (server: McpServerConfig): Entry => {
    const key = entryKey(server, secretOf)
    const known = entries.get(key)
    if (known) return known
    const id = usedIds.has(server.id) ? newId() : server.id
    usedIds.add(id)
    const entry: Entry = {
      server: rekeyed(server, id),
      secrets: mcpSecretRefs(server).map((item) => ({
        account: item.account,
        value: secretOf(item)
      }))
    }
    entries.set(key, entry)
    return entry
  }
  const spaceIds = new Map(
    legacy.spaces.map((space) => [
      space.id,
      [...new Set((space.mcpServers ?? []).map((server) => entryOf(server).server.id))]
    ])
  )
  const overlays = new Map<string, McpOverlay>()
  for (const project of legacy.projects) {
    const space = legacy.spaces.find(({ id }) => id === project.spaceId)
    const byName = new Map((space?.mcpServers ?? []).map((server) => [server.name, server]))
    for (const server of project.overrides?.mcpServers ?? []) byName.set(server.name, server)
    const wanted = new Set([...byName.values()].map((server) => entryOf(server).server.id))
    const inSpace = spaceIds.get(project.spaceId) ?? []
    const overlay = {
      enabled: [...wanted].filter((id) => !inSpace.includes(id)),
      disabled: inSpace.filter((id) => !wanted.has(id))
    }
    if (overlay.enabled.length > 0 || overlay.disabled.length > 0) overlays.set(project.id, overlay)
  }
  const list = [...entries.values()]
  uniqueNames(list)
  return {
    state: {
      ...legacy,
      version: STATE_VERSION,
      mcpServers: list.map(({ server }) => server),
      spaces: legacy.spaces.map((space) => {
        const next: Record<string, unknown> = { ...space, mcpServerIds: spaceIds.get(space.id) }
        delete next['mcpServers']
        return next
      }),
      projects: legacy.projects.map((project) => {
        const overrides: Record<string, unknown> = { ...project.overrides }
        delete overrides['mcpServers']
        const overlay = overlays.get(project.id)
        if (overlay) overrides['mcpOverlay'] = overlay
        return { ...project, overrides }
      })
    },
    writes: list.flatMap(({ server, secrets }) =>
      secrets.flatMap(({ account, value }) =>
        value === null ? [] : [{ service: mcpSecretService(server.id), account, value }]
      )
    ),
    retired: legacyMcpCredentials(legacy)
  }
}

export interface MigrationKeychain {
  read: typeof readSecret
  write: typeof writeSecret
  remove: typeof deleteSecret
}

const KEYCHAIN: MigrationKeychain = { read: readSecret, write: writeSecret, remove: deleteSecret }

function credentialKey({ service, account }: McpCredential): string {
  return JSON.stringify([service, account])
}

async function removeAll(keychain: MigrationKeychain, items: McpCredential[]): Promise<boolean> {
  const results = await Promise.allSettled(
    items.map(({ service, account }) => keychain.remove(service, account))
  )
  return results.every(({ status }) => status === 'fulfilled')
}

async function finishRetired(filePath: string, keychain: MigrationKeychain): Promise<boolean> {
  const contents = await unlessCode('ENOENT', null, readFile(filePath, 'utf8'))
  if (contents === null) return true
  let items: unknown
  try {
    items = JSON.parse(contents)
  } catch {
    return false
  }
  if (
    !Array.isArray(items) ||
    !items.every(
      (item): item is McpCredential =>
        isRecord(item) &&
        Object.keys(item).length === 2 &&
        typeof item['service'] === 'string' &&
        typeof item['account'] === 'string'
    )
  )
    return false
  if (!(await removeAll(keychain, items))) return false
  await rm(filePath, { force: true })
  return true
}

// Runs before the store opens; saves pending old-item deletions before the state changes.
// After saving the state, and on later starts, retries deletions until every old item is gone.
export async function migrateMcpState(
  filePath: string,
  keychain: MigrationKeychain = KEYCHAIN,
  newId: () => string = randomUUID
): Promise<boolean> {
  const pending = join(dirname(filePath), 'mcp-secrets-retired.json')
  const contents = await unlessCode('ENOENT', null, readFile(filePath, 'utf8'))
  if (contents === null) return finishRetired(pending, keychain)
  let parsed: unknown
  try {
    parsed = JSON.parse(contents)
  } catch {
    return finishRetired(pending, keychain)
  }
  if (!isLegacyState(parsed)) return finishRetired(pending, keychain)
  const values = new Map<string, string | null>()
  try {
    for (const item of legacyMcpCredentials(parsed)) {
      values.set(credentialKey(item), await keychain.read(item.service, item.account))
    }
  } catch (cause) {
    throw new Error(t('errors.mcp.migrationFailed'), { cause })
  }
  const plan = planMcpMigration(parsed, (item) => values.get(credentialKey(item)) ?? null, newId)
  const written: McpCredential[] = []
  try {
    for (const { service, account, value } of plan.writes) {
      written.push({ service, account })
      await keychain.write(service, account, value)
    }
  } catch (cause) {
    await removeAll(keychain, written)
    throw new Error(t('errors.mcp.migrationFailed'), { cause })
  }
  try {
    await writeStateFile(pending, plan.retired)
    await writeStateFile(filePath, stamped(plan.state))
  } catch (cause) {
    await removeAll(keychain, written)
    try {
      await rm(pending, { force: true })
    } catch (cleanupCause) {
      throw new Error(t('errors.mcp.migrationSaveFailed'), { cause: cleanupCause })
    }
    throw new Error(t('errors.mcp.migrationSaveFailed'), { cause })
  }
  return finishRetired(pending, keychain)
}
