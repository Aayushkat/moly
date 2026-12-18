import type { AppState, McpServerConfig } from '../../src/shared/types'

function listed(state: AppState, servers: McpServerConfig[]): McpServerConfig[] {
  const ids = new Set(servers.map(({ id }) => id))
  return [...state.mcpServers.filter(({ id }) => !ids.has(id)), ...servers]
}

// The servers join the list in Settings and are the ones switched on in the space.
export function withSpaceMcpServers(state: AppState, servers: McpServerConfig[], index = 0): void {
  state.mcpServers = listed(state, servers)
  state.spaces[index].mcpServerIds = servers.map(({ id }) => id)
}

// The servers join the list in Settings and the project switches them on.
export function withProjectMcpServers(
  state: AppState,
  servers: McpServerConfig[],
  index = 0
): void {
  state.mcpServers = listed(state, servers)
  state.projects[index].overrides.mcpOverlay = {
    enabled: servers.map(({ id }) => id),
    disabled: []
  }
}
