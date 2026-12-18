import type { AppState, LinearAccount, HttpMcpServer, McpServerConfig } from './types'

export const LINEAR_MCP_URL = 'https://mcp.linear.app/mcp'
export const LINEAR_ID = /^[A-Za-z0-9]{1,10}-\d{1,9}$/
export const LINEAR_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function isLinearServer(server: McpServerConfig): server is HttpMcpServer {
  if (server.transport !== 'http') return false
  const url = URL.parse(server.url)
  return url?.protocol === 'https:' && url.hostname === 'mcp.linear.app'
}

export type KeyedLinearServer = HttpMcpServer & { headerSecretRef: string }

export function holdsLinearKey(server: McpServerConfig): server is KeyedLinearServer {
  return isLinearServer(server) && Boolean(server.headerSecretRef)
}

export function linearIssueUrlId(raw: string): { workspace: string; id: string } | null {
  const url = URL.parse(raw)
  if (url?.protocol !== 'https:' || url.host !== 'linear.app') return null
  const parts = /^\/([a-z0-9][a-z0-9-]{0,63})\/issue\/([^/]+)(?:\/|$)/.exec(url.pathname)
  if (!parts || !LINEAR_ID.test(parts[2])) return null
  return { workspace: parts[1], id: parts[2] }
}

export function spaceLinearAccount(state: AppState, spaceId: string): LinearAccount | null {
  const space = state.spaces.find(({ id }) => id === spaceId)
  return state.linearAccounts.find(({ id }) => id === space?.identity.linearAccountId) ?? null
}
