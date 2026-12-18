import { isHiggsfieldServer } from './higgsfield'
import { isLinearServer } from './linear'
import type { McpServerConfig, Project, Space } from './types'

// Linear and Higgsfield reach agents through Moly Lab's own tools, never as a hand-added server.
export function givenToAgents(server: McpServerConfig): boolean {
  return !isLinearServer(server) && !isHiggsfieldServer(server)
}

export function projectUsesMcpServer(space: Space, project: Project, serverId: string): boolean {
  const overlay = project.overrides.mcpOverlay
  if (overlay?.enabled.includes(serverId)) return true
  if (overlay?.disabled.includes(serverId)) return false
  return space.mcpServerIds.includes(serverId)
}

// In the order of the list in Settings.
export function resolveMcpServers(
  servers: McpServerConfig[],
  space: Space,
  project: Project
): McpServerConfig[] {
  return servers.filter(({ id }) => projectUsesMcpServer(space, project, id))
}
