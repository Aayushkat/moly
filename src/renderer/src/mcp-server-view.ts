import { givenToAgents, projectUsesMcpServer } from '../../shared/mcp-assignment'
import {
  DEFAULT_MCP_HEADER_NAME,
  type McpSecretStatus,
  type McpServerConfig,
  type Project,
  type Space
} from '../../shared/types'

// stored is null until Keychain has been read for the server.
export interface McpSecretView {
  name: string
  stored: boolean | null
}

// A project whose overlay turns the server on or off against its space.
export interface McpProjectException {
  project: Project
  on: boolean
}

export interface McpServerView {
  secrets: McpSecretView[]
  missing: number
  spaces: Space[]
  exceptions: McpProjectException[]
}

// Linear and Higgsfield never reach agents, so their secrets are not asked for here.
function mcpSecrets(server: McpServerConfig, status: McpSecretStatus | undefined): McpSecretView[] {
  if (!givenToAgents(server)) return []
  if (server.transport === 'http') {
    if (server.headerSecretRef === undefined) return []
    return [
      {
        name: server.headerName ?? DEFAULT_MCP_HEADER_NAME,
        stored: status ? status.header === true : null
      }
    ]
  }
  return Object.keys(server.envSecretRefs ?? {}).map((name) => ({
    name,
    stored: status ? status.env[name] === true : null
  }))
}

const missingCount = (secrets: McpSecretView[]): number =>
  secrets.filter(({ stored }) => stored === false).length

export function mcpServersMissingSecrets(
  servers: McpServerConfig[],
  statuses: Record<string, McpSecretStatus>
): number {
  return servers.filter((server) => missingCount(mcpSecrets(server, statuses[server.id])) > 0)
    .length
}

export function mcpServerView(
  server: McpServerConfig,
  status: McpSecretStatus | undefined,
  spaces: Space[],
  projects: Project[]
): McpServerView {
  const secrets = mcpSecrets(server, status)
  const exceptions = projects.flatMap((project) => {
    const space = spaces.find(({ id }) => id === project.spaceId)
    if (!space) return []
    const on = projectUsesMcpServer(space, project, server.id)
    return on === space.mcpServerIds.includes(server.id) ? [] : [{ project, on }]
  })
  return {
    secrets,
    missing: missingCount(secrets),
    spaces: spaces.filter(({ mcpServerIds }) => mcpServerIds.includes(server.id)),
    exceptions
  }
}
