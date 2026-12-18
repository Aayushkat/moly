import { isAccountFrozen } from '../shared/account-freeze'
import { t } from '../renderer/src/strings/t'
import {
  accountIdsFor,
  HAS_DEFAULT_LOGIN,
  type AgentKind,
  type AppState,
  type McpServerConfig,
  type SpaceIdentity
} from '../shared/types'

export function pickAccountId(identity: SpaceIdentity, agent: AgentKind): string | null {
  return accountIdsFor(identity, agent)[0] ?? null
}

// undefined picks the space's first account; null asks for the default login, which an agent
// without one replaces with the space's account.
export function sessionAccountId(
  identity: SpaceIdentity,
  agent: AgentKind,
  requested: string | null | undefined
): string | null {
  return requested === undefined || (requested === null && !HAS_DEFAULT_LOGIN[agent])
    ? pickAccountId(identity, agent)
    : requested
}

export class FreezeRefusal extends Error {}

// The account a new session may start on: a requested one must not be frozen, and an
// unrequested one is the space's first account that is not.
export function unfrozenAccountId(
  state: AppState,
  spaceId: string,
  identity: SpaceIdentity,
  agent: AgentKind,
  requested: string | null | undefined,
  now: number = Date.now()
): string | null | undefined {
  const frozen = (id: string): boolean => isAccountFrozen(state, id, spaceId, now)
  const label = (id: string): string => state.aiAccounts.find((a) => a.id === id)?.label ?? id
  if (requested !== undefined && requested !== null && frozen(requested))
    throw new FreezeRefusal(t('limits.freeze.accountFrozen', { label: label(requested) }))
  if (requested !== undefined && (requested !== null || HAS_DEFAULT_LOGIN[agent])) return requested
  const ids = accountIdsFor(identity, agent)
  const free = ids.find((id) => !frozen(id))
  if (ids.length && free === undefined)
    throw new FreezeRefusal(t('limits.freeze.allFrozen', { agent: t(`vendor.${agent}`) }))
  return free ?? requested
}

export function mcpSecretService(serverId: string): string {
  return `molylab:mcp-server:${serverId}`
}

export const HEADER_SECRET_ACCOUNT = 'header'

export function envSecretAccount(varName: string): string {
  return `env:${varName}`
}

export function ownedMcpSecretRef(serverId: string, ref: string): string {
  const base = mcpSecretService(serverId)
  const suffix = ref.slice(base.length)
  return ref.startsWith(base) && /^:\d+$/.test(suffix) ? ref : base
}

export function stagedMcpSecretService(serverId: string, revision: number): string {
  return `${mcpSecretService(serverId)}:${revision}`
}

export interface McpCredential {
  service: string
  account: string
}

export function mcpSecretRefs(server: McpServerConfig): McpCredential[] {
  return server.transport === 'http'
    ? server.headerSecretRef
      ? [{ service: server.headerSecretRef, account: HEADER_SECRET_ACCOUNT }]
      : []
    : Object.entries(server.envSecretRefs ?? {}).map(([name, service]) => ({
        service,
        account: envSecretAccount(name)
      }))
}

export function mcpCredentials(servers: McpServerConfig[]): McpCredential[] {
  return servers.flatMap((server) =>
    mcpSecretRefs(server).map(({ service, account }) => ({
      service: ownedMcpSecretRef(server.id, service),
      account
    }))
  )
}

export function unusedCredentials(items: McpCredential[], keep: McpCredential[]): McpCredential[] {
  return items.filter(
    ({ service, account }) =>
      !keep.some((item) => item.service === service && item.account === account)
  )
}
