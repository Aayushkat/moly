import type { McpServer } from '@agentclientprotocol/sdk'

export const BROWSER_MCP_NAME = 'preview'

export interface BrowserMcpInput {
  endpoint: string
  token: string
  nodePath: string
  launcherPath: string
  binPath: string
}

export function browserMcpServer(input: BrowserMcpInput): McpServer {
  return {
    name: BROWSER_MCP_NAME,
    command: input.nodePath,
    args: [input.launcherPath],
    env: Object.entries({
      ELECTRON_RUN_AS_NODE: '1',
      CHROME_DEVTOOLS_MCP_NO_CONFIG_DISCOVERY: '1',
      CHROME_DEVTOOLS_MCP_NO_USAGE_STATISTICS: '1',
      CHROME_DEVTOOLS_MCP_NO_UPDATE_CHECKS: '1',
      MOLY_PREVIEW_BIN: input.binPath,
      MOLY_PREVIEW_WS: input.endpoint,
      MOLY_PREVIEW_TOKEN: input.token
    }).map(([name, value]) => ({ name, value }))
  }
}

export function driverArgs(endpoint: string, token: string): string[] {
  return [
    '--wsEndpoint',
    endpoint,
    '--wsHeaders',
    JSON.stringify({ Authorization: `Bearer ${token}` }),
    '--no-usage-statistics',
    '--no-performance-crux'
  ]
}
