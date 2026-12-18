import { join } from 'node:path'
import { parse } from 'smol-toml'
import type { ConfigItem } from '../../../shared/types'
import { t } from '../../../renderer/src/strings/t'
import { isRecord } from '../../../shared/record'
import { errorItem, markdownItems, readTextFile, type ItemContext } from './common'
import { mcpItems } from './mcp'
import { skillItems } from './skills'

export async function readCodexSet(root: string, ctx: ItemContext): Promise<ConfigItem[]> {
  return [
    ...(await skillItems(join(root, 'skills'), ctx)),
    ...(await markdownItems(join(root, 'AGENTS.md'), ctx, 'agentsmd'))
  ]
}

export async function codexMcpItems(path: string, ctx: ItemContext): Promise<ConfigItem[]> {
  const read = await readTextFile(path)
  if ('missing' in read) return []
  if ('error' in read) return [errorItem(ctx, 'mcp', path, read.error)]
  let config: Record<string, unknown>
  try {
    config = parse(read.text)
  } catch {
    return [errorItem(ctx, 'mcp', path, t('config.malformed', { path }))]
  }
  const servers = config['mcp_servers']
  return isRecord(servers) ? mcpItems(servers, ctx, path) : []
}
