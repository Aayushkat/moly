import { basename, join, relative } from 'node:path'
import type { ConfigItem } from '../../../shared/types'
import { t } from '../../../renderer/src/strings/t'
import { codeOf } from '../../errno'
import { walk } from '../fs-safe'
import { errorItem, makeItem, preview, readTextFile, type ItemContext } from './common'
import { parseFrontmatter } from './frontmatter'
import { maskCommand } from './mask'

export const SKIPPED_DIRS = new Set([
  'node_modules',
  '.git',
  '.molylab-trash',
  '.molylab-preserved'
])

const isSkippedEntry = (name: string): boolean =>
  SKIPPED_DIRS.has(name) || name.startsWith('.molylab-staging-')

export async function frontmatterItem(
  ctx: ItemContext,
  kind: 'skill' | 'agent' | 'command',
  path: string,
  fallbackName: string,
  pluginId: string | null = null,
  named = true
): Promise<ConfigItem | null> {
  const read = await readTextFile(path)
  if ('missing' in read) return null
  if ('error' in read) return errorItem(ctx, kind, path, read.error, pluginId, fallbackName)
  const front = parseFrontmatter(read.text)
  return makeItem(ctx, {
    kind,
    name: (named && front.name) || fallbackName,
    path,
    description: front.description ?? '',
    detail: kind === 'command' ? maskCommand(preview(front.body)) : preview(front.body),
    pluginId,
    ...(front.malformed && { error: t('config.badFrontmatter', { path }) })
  })
}

// Skills live at <dir>/<name>/SKILL.md. A linked skill folder is not followed, so it is not listed.
export async function skillItems(
  dir: string,
  ctx: ItemContext,
  pluginId: string | null = null
): Promise<ConfigItem[]> {
  let entries
  try {
    entries = await walk(dir, { maxDepth: 1, skip: isSkippedEntry })
  } catch (error) {
    const message = t('config.unreadable', { path: dir, code: codeOf(error) })
    return [errorItem(ctx, 'skill', dir, message, pluginId)]
  }
  const items: ConfigItem[] = []
  for (const entry of entries) {
    if (entry.type !== 'dir') continue
    const item = await frontmatterItem(
      ctx,
      'skill',
      join(entry.path, 'SKILL.md'),
      basename(entry.path),
      pluginId
    )
    if (item) items.push(item)
  }
  return items
}

export async function definitionItems(
  dir: string,
  ctx: ItemContext,
  kind: 'agent' | 'command'
): Promise<ConfigItem[]> {
  const items: ConfigItem[] = []
  try {
    const entries = await walk(dir, { skip: isSkippedEntry })
    for (const entry of entries) {
      if (entry.type !== 'file' || !entry.path.endsWith('.md')) continue
      const name = relative(dir, entry.path).slice(0, -3).replaceAll('/', ':')
      const item = await frontmatterItem(ctx, kind, entry.path, name, null, kind === 'agent')
      if (item) items.push(item)
    }
  } catch (error) {
    items.push(
      errorItem(ctx, kind, dir, t('config.unreadable', { path: dir, code: codeOf(error) }))
    )
  }
  return items
}
