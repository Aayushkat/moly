import type { AppState, ConfigItem, Space } from '../../../shared/types'
import { t } from '../../../renderer/src/strings/t'
import { isRecord } from '../../../shared/record'
import { errorItem, makeItem, type ItemContext } from './common'
import { MASK, maskCommandLine, maskUrl } from './mask'

const stringArray = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : []

function describeServer(config: Record<string, unknown>): { transport: string; detail: string } {
  const lines: string[] = []
  let transport = 'stdio'
  if (typeof config['url'] === 'string') {
    transport = 'http'
    lines.push(maskUrl(config['url']))
  } else if (typeof config['command'] === 'string') {
    lines.push(maskCommandLine([config['command'], ...stringArray(config['args'])]))
  }
  const env = config['env']
  if (isRecord(env)) {
    for (const key of Object.keys(env)) lines.push(`${key}=${MASK}`)
  }
  const headers = config['headers'] ?? config['http_headers']
  if (isRecord(headers)) {
    for (const key of Object.keys(headers)) lines.push(`${key}: ${MASK}`)
  }
  return { transport, detail: lines.join('\n') }
}

export function mcpItems(
  servers: Record<string, unknown>,
  ctx: ItemContext,
  path: string,
  pluginId: string | null = null
): ConfigItem[] {
  return Object.entries(servers).map(([name, config]) => {
    if (!isRecord(config)) {
      return errorItem(ctx, 'mcp', path, t('config.badServer', { name, path }), pluginId, name)
    }
    const { transport, detail } = describeServer(config)
    return makeItem(ctx, { kind: 'mcp', name, path, description: transport, detail, pluginId })
  })
}

export function spaceMcpItems(state: AppState, space: Space, ctx: ItemContext): ConfigItem[] {
  const stored = t('mcp.stored')
  const servers = state.mcpServers.filter(({ id }) => space.mcpServerIds.includes(id))
  return servers.map((server) => {
    const lines: string[] = []
    if (server.transport === 'http') {
      lines.push(maskUrl(server.url))
      if (server.headerName && server.headerSecretRef) lines.push(`${server.headerName}: ${stored}`)
    } else {
      lines.push(maskCommandLine([server.command, ...(server.args ?? [])]))
      for (const name of Object.keys(server.envSecretRefs ?? {})) lines.push(`${name}=${stored}`)
    }
    return makeItem(ctx, {
      kind: 'mcp',
      name: server.name,
      path: `molylab:mcp/${server.id}`,
      description: server.transport,
      detail: lines.join('\n')
    })
  })
}
