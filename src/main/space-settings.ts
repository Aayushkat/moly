import { givenToAgents } from '../shared/mcp-assignment'
import { isAbsolute, join } from 'node:path'
import { randomUUID } from 'node:crypto'
import {
  accountIdsFor,
  AGENT_KINDS,
  EMPTY_IDENTITY,
  type AppState,
  type McpServerConfig,
  type McpServerInput,
  type McpScope,
  type Project,
  type SpaceIdentity
} from '../shared/types'
import { byId } from '../shared/by-id'
import { t, type StringKey } from '../renderer/src/strings/t'
import {
  envSecretAccount,
  HEADER_SECRET_ACCOUNT,
  stagedMcpSecretService,
  ownedMcpSecretRef
} from './identity'
import type { writeSecret } from './secrets/owned'
import { BROWSER_MCP_NAME } from './preview/browser-mcp'

export const MCP_NAME_MAX_LENGTH = 40
const MCP_NAME = new RegExp(`^[A-Za-z0-9_-]{1,${MCP_NAME_MAX_LENGTH}}$`)

export const MCP_HEADER_NAME = /^[A-Za-z0-9-]{1,64}$/

const MCP_ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/

export const MOLYLAB_MCP_NAME = 'molylab'

export const RESERVED_MCP_NAMES = [MOLYLAB_MCP_NAME, BROWSER_MCP_NAME] as const

// Git strips these from both ends of an author name and refuses a name left empty.
function gitKeepsCharacter(character: string): boolean {
  return character > ' ' && !`.,:;<>"'\\`.includes(character)
}

export function validateIdentity<T extends Partial<SpaceIdentity>>(
  state: AppState,
  identity: T,
  home: string,
  stat: (path: string) => { isFile(): boolean } | undefined
): T {
  for (const vendor of AGENT_KINDS) {
    const ids = accountIdsFor({ ...EMPTY_IDENTITY, ...identity }, vendor)
    for (const id of ids) {
      if (!state.aiAccounts.some((account) => account.id === id && account.vendor === vendor)) {
        throw new Error(t(`errors.identity.${vendor}AccountUnknown`, { id }))
      }
    }
  }
  if (
    identity.githubAccountId != null &&
    !state.githubAccounts.some((account) => account.id === identity.githubAccountId)
  ) {
    throw new Error(t('errors.identity.githubAccountUnknown', { id: identity.githubAccountId }))
  }
  if (
    identity.linearAccountId != null &&
    !state.linearAccounts.some((account) => account.id === identity.linearAccountId)
  )
    throw new Error(t('errors.identity.linearAccountUnknown'))
  if (
    identity.jiraAccountId != null &&
    !state.jiraAccounts.some((account) => account.id === identity.jiraAccountId)
  )
    throw new Error(t('errors.identity.jiraAccountUnknown'))
  if (
    identity.higgsfieldAccountId != null &&
    !state.higgsfieldAccounts.some((account) => account.id === identity.higgsfieldAccountId)
  )
    throw new Error(t('errors.identity.higgsfieldAccountUnknown'))
  if (identity.commitName != null && ![...identity.commitName].some(gitKeepsCharacter)) {
    throw new Error(t('errors.identity.commitNameInvalid'))
  }
  if (identity.commitEmail != null && !/^[^\s@]+@[^\s@]+$/.test(identity.commitEmail.trim())) {
    throw new Error(t('errors.identity.commitEmailInvalid'))
  }
  if (identity.sshKeyPath != null) {
    const path = identity.sshKeyPath.startsWith('~/')
      ? join(home, identity.sshKeyPath.slice(2))
      : identity.sshKeyPath
    if (path.includes('${')) {
      throw new Error(t('errors.identity.sshKeyExpansionUnsupported'))
    }
    if (path.endsWith('.pub')) {
      throw new Error(t('errors.identity.privateKeyRequired'))
    }
    const key = isAbsolute(path) ? stat(path) : undefined
    if (!key) {
      throw new Error(t('errors.identity.sshKeyMissing', { path }))
    }
    if (!key.isFile()) {
      throw new Error(t('errors.identity.sshKeyNotFile', { path }))
    }
    return { ...identity, sshKeyPath: path }
  }
  return identity
}

export function validHttpUrl(value: string): boolean {
  const url = URL.parse(value)
  return (
    url !== null &&
    !url.username &&
    !url.password &&
    (url.protocol === 'https:' ||
      (url.protocol === 'http:' && ['127.0.0.1', 'localhost'].includes(url.hostname)))
  )
}

/** What stops a server definition from being saved, apart from clashing with another server; null when none does. */
export function mcpServerProblem(server: McpServerInput, envNames: string[]): StringKey | null {
  if (!MCP_NAME.test(server.name)) return 'errors.mcp.nameInvalid'
  if (RESERVED_MCP_NAMES.some((name) => name === server.name)) return 'errors.mcp.nameReserved'
  if (server.transport === 'http') {
    if (!validHttpUrl(server.url)) return 'errors.mcp.urlInvalid'
    if (!givenToAgents({ ...server, id: server.id ?? '' })) return 'errors.mcp.builtInHost'
    if (server.headerName !== undefined && !MCP_HEADER_NAME.test(server.headerName)) {
      return 'errors.mcp.headerNameInvalid'
    }
    return null
  }
  if (!server.command) return 'errors.mcp.commandRequired'
  if (envNames.some((name) => !MCP_ENV_NAME.test(name))) return 'errors.mcp.envNameInvalid'
  return null
}

function validateMcpServer(
  servers: McpServerConfig[],
  server: McpServerInput,
  envNames: string[]
): void {
  if (server.id !== undefined && !servers.some(({ id }) => id === server.id)) {
    throw new Error(t('errors.mcp.serverUnknown', { id: server.id }))
  }
  if (servers.some(({ id, name }) => name === server.name && id !== server.id)) {
    throw new Error(t('errors.mcp.nameDuplicate', { name: server.name }))
  }
  const problem = mcpServerProblem(server, envNames)
  if (problem !== null) throw new Error(t(problem))
}

// `missing` names secrets that have no value yet: each gets a reference without a Keychain item, so
// the server shows them as missing and launches skip it until they are added.
export async function saveMcpServer(
  state: AppState,
  server: McpServerInput,
  secrets: {
    header?: string
    env?: Record<string, string>
    missing?: { header?: boolean; env?: string[] }
  },
  write: typeof writeSecret
): Promise<McpServerConfig> {
  server =
    server.transport === 'http'
      ? { ...server, url: server.url.trim() }
      : { ...server, command: server.command.trim() }
  const servers = state.mcpServers
  const env = Object.entries(server.transport === 'stdio' ? (secrets.env ?? {}) : {})
  const missingEnv = server.transport === 'stdio' ? (secrets.missing?.env ?? []) : []
  validateMcpServer(servers, server, [...env.map(([name]) => name), ...missingEnv])
  const existing = servers.find(({ id }) => id === server.id)
  const id = existing?.id ?? randomUUID()
  const replacesSecret =
    server.transport === 'http' ? Boolean(secrets.header) : env.some(([, value]) => Boolean(value))
  const revision = (existing?.revision ?? 0) + (replacesSecret ? 1 : 0)
  const service = stagedMcpSecretService(id, revision)
  let saved: McpServerConfig
  if (server.transport === 'http') {
    saved = { id, name: server.name, transport: 'http', url: server.url }
    if (server.headerName !== undefined) saved.headerName = server.headerName
    if (existing?.transport === 'http' && existing.headerSecretRef !== undefined) {
      saved.headerSecretRef = ownedMcpSecretRef(id, existing.headerSecretRef)
    }
    if (secrets.header) {
      await write(service, HEADER_SECRET_ACCOUNT, secrets.header)
      saved.headerSecretRef = service
    } else if (secrets.missing?.header && saved.headerSecretRef === undefined) {
      saved.headerSecretRef = service
    }
  } else {
    saved = { id, name: server.name, transport: 'stdio', command: server.command }
    if (server.args !== undefined) saved.args = [...server.args]
    const refs: Record<string, string> = Object.fromEntries(
      Object.entries(existing?.transport === 'stdio' ? (existing.envSecretRefs ?? {}) : {}).map(
        ([name, ref]) => [name, ownedMcpSecretRef(id, ref)]
      )
    )
    for (const [name, value] of env) {
      if (!value) continue
      await write(service, envSecretAccount(name), value)
      refs[name] = service
    }
    for (const name of missingEnv) refs[name] ??= service
    if (Object.keys(refs).length > 0) saved.envSecretRefs = refs
  }
  if (replacesSecret || existing?.revision !== undefined) saved.revision = revision
  state.mcpServers = existing
    ? servers.map((item) => (item.id === saved.id ? saved : item))
    : [...servers, saved]
  return saved
}

// Clears the server from every space and project; McpChanges deletes its Keychain items.
export function removeMcpServer(state: AppState, serverId: string): void {
  knownMcpServer(state, serverId)
  state.mcpServers = state.mcpServers.filter(({ id }) => id !== serverId)
  for (const space of state.spaces) space.mcpServerIds = without(space.mcpServerIds, serverId)
  for (const project of state.projects) {
    const overlay = project.overrides.mcpOverlay
    if (overlay)
      setProjectOverlay(
        project,
        without(overlay.enabled, serverId),
        without(overlay.disabled, serverId)
      )
  }
}

// A project switch that matches its space leaves the project following the space.
export function assignMcpServer(
  state: AppState,
  scope: McpScope,
  serverId: string,
  on: boolean
): void {
  knownMcpServer(state, serverId)
  if ('spaceId' in scope) {
    const space = byId(state.spaces, scope.spaceId, 'space')
    space.mcpServerIds = [...without(space.mcpServerIds, serverId), ...(on ? [serverId] : [])]
    return
  }
  const project = byId(state.projects, scope.projectId, 'project')
  const inSpace = byId(state.spaces, project.spaceId, 'space').mcpServerIds.includes(serverId)
  const overlay = project.overrides.mcpOverlay ?? { enabled: [], disabled: [] }
  setProjectOverlay(
    project,
    [...without(overlay.enabled, serverId), ...(on && !inSpace ? [serverId] : [])],
    [...without(overlay.disabled, serverId), ...(!on && inSpace ? [serverId] : [])]
  )
}

function knownMcpServer(state: AppState, serverId: string): void {
  if (!state.mcpServers.some(({ id }) => id === serverId)) {
    throw new Error(t('errors.mcp.serverUnknown', { id: serverId }))
  }
}

function without(ids: string[], serverId: string): string[] {
  return ids.filter((id) => id !== serverId)
}

function setProjectOverlay(project: Project, enabled: string[], disabled: string[]): void {
  if (enabled.length === 0 && disabled.length === 0) delete project.overrides.mcpOverlay
  else project.overrides.mcpOverlay = { enabled, disabled }
}
