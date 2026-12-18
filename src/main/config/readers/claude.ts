import { lstat } from 'node:fs/promises'
import { join } from 'node:path'
import type { ConfigItem, PluginOverlay } from '../../../shared/types'
import { t } from '../../../renderer/src/strings/t'
import { isRecord } from '../../../shared/record'
import { codeOf, unlessCode } from '../../errno'
import {
  MAX_CLAUDE_JSON_BYTES,
  errorItem,
  makeItem,
  markdownItems,
  parseObject,
  readJsonObject,
  readTextFile,
  type ItemContext
} from './common'
import { maskCommand, maskSettingsValue } from './mask'
import { mcpItems } from './mcp'
import {
  loadInstalledPlugins,
  installedPluginsPath,
  readEnabledPlugins,
  selectActiveInstall
} from './plugins'
import { definitionItems, skillItems } from './skills'

const NOT_SETTINGS = new Set(['hooks', 'enabledPlugins'])

const isHookGroup = (group: unknown): group is Record<string, unknown> & { hooks: unknown[] } =>
  isRecord(group) && Array.isArray(group['hooks'])

function hookItems(
  hooks: unknown,
  ctx: ItemContext,
  path: string,
  pluginId: string | null = null
): ConfigItem[] {
  const bad = (name: string): ConfigItem =>
    errorItem(ctx, 'hook', path, t('config.badHooks', { name, path }), pluginId, name)
  if (!isRecord(hooks)) return [bad('hooks')]
  const items: ConfigItem[] = []
  for (const [event, groups] of Object.entries(hooks)) {
    if (!Array.isArray(groups) || !groups.every(isHookGroup)) {
      items.push(bad(event))
      continue
    }
    for (const group of groups) {
      const matcher = typeof group['matcher'] === 'string' ? group['matcher'] : ''
      for (const hook of group['hooks']) {
        const body = isRecord(hook) ? (hook['command'] ?? hook['url'] ?? hook['prompt']) : null
        const type = isRecord(hook) && typeof hook['type'] === 'string' ? hook['type'] : 'command'
        items.push(
          makeItem(ctx, {
            kind: 'hook',
            name: event,
            path,
            description: matcher,
            detail: `${type}: ${typeof body === 'string' ? maskCommand(body) : ''}`,
            pluginId
          })
        )
      }
    }
  }
  return items
}

async function settingsItems(
  path: string,
  ctx: ItemContext,
  withSettings: boolean
): Promise<{ items: ConfigItem[]; enabled: Map<string, boolean> }> {
  const none = new Map<string, boolean>()
  const read = await readTextFile(path)
  if ('missing' in read) return { items: [], enabled: none }
  if ('error' in read)
    return { items: [errorItem(ctx, 'setting', path, read.error)], enabled: none }
  const parsed = parseObject(read.text, path)
  if ('error' in parsed)
    return { items: [errorItem(ctx, 'setting', path, parsed.error)], enabled: none }
  const items: ConfigItem[] = []
  if ('hooks' in parsed.value) items.push(...hookItems(parsed.value['hooks'], ctx, path))
  if (withSettings) {
    for (const [key, value] of Object.entries(parsed.value)) {
      if (NOT_SETTINGS.has(key)) continue
      items.push(
        makeItem(ctx, {
          kind: 'setting',
          name: key,
          path,
          detail: JSON.stringify(maskSettingsValue(key, value))
        })
      )
    }
  }
  return { items, enabled: readEnabledPlugins([read.text]) }
}

export async function mcpFileItems(path: string, ctx: ItemContext): Promise<ConfigItem[]> {
  const read = await readJsonObject(path, MAX_CLAUDE_JSON_BYTES)
  if ('missing' in read) return []
  if ('error' in read) return [errorItem(ctx, 'mcp', path, read.error)]
  const servers = read.value['mcpServers']
  return isRecord(servers) ? mcpItems(servers, ctx, path) : []
}

async function pluginItems(
  root: string,
  ctx: ItemContext,
  enabled: Map<string, boolean>,
  overlay: PluginOverlay | null
): Promise<ConfigItem[]> {
  const registry = await loadInstalledPlugins(root)
  const items: ConfigItem[] = []
  if (registry.error !== null) {
    items.push(errorItem(ctx, 'plugin', installedPluginsPath(root), registry.error))
  }
  for (const id of Object.keys(registry.plugins).sort()) {
    const install = selectActiveInstall(registry.plugins[id] ?? [], null)
    if (install === null) continue
    const manifestPath = join(install.installPath, '.claude-plugin', 'plugin.json')
    const manifest = await readJsonObject(manifestPath)
    const manifestValue = 'value' in manifest ? manifest.value : null
    const isEnabled = overlay?.enabled.includes(id)
      ? true
      : overlay?.disabled.includes(id)
        ? false
        : (enabled.get(id) ?? false)
    items.push(
      makeItem(ctx, {
        kind: 'plugin',
        name: id,
        path: install.installPath,
        enabled: isEnabled,
        detail: install.version ?? '',
        description:
          typeof manifestValue?.['description'] === 'string' ? manifestValue['description'] : ''
      })
    )
    if ('error' in manifest) items.push(errorItem(ctx, 'plugin', manifestPath, manifest.error, id))
    items.push(...(await skillItems(join(install.installPath, 'skills'), ctx, id)))

    const hooksPath = join(install.installPath, 'hooks', 'hooks.json')
    const hooks = await readJsonObject(hooksPath)
    if ('error' in hooks) items.push(errorItem(ctx, 'hook', hooksPath, hooks.error, id))
    else if ('value' in hooks) items.push(...hookItems(hooks.value['hooks'], ctx, hooksPath, id))

    const mcpPath = join(install.installPath, '.mcp.json')
    const mcp = await readJsonObject(mcpPath)
    if ('error' in mcp) items.push(errorItem(ctx, 'mcp', mcpPath, mcp.error, id))
    else if ('value' in mcp) {
      const servers = isRecord(mcp.value['mcpServers']) ? mcp.value['mcpServers'] : mcp.value
      items.push(...mcpItems(servers, ctx, mcpPath, id))
    }
    const manifestServers = manifestValue?.['mcpServers']
    if (isRecord(manifestServers)) items.push(...mcpItems(manifestServers, ctx, manifestPath, id))
  }
  return items
}

export async function readClaudeSet(
  root: string,
  ctx: ItemContext,
  overlay: PluginOverlay | null
): Promise<ConfigItem[]> {
  const settings = await settingsItems(join(root, 'settings.json'), ctx, true)
  return [
    ...(await skillItems(join(root, 'skills'), ctx)),
    ...settings.items,
    ...(await markdownItems(join(root, 'CLAUDE.md'), ctx, 'claudemd')),
    ...(await pluginItems(root, ctx, settings.enabled, overlay))
  ]
}

export async function readClaudeProject(repo: string, ctx: ItemContext): Promise<ConfigItem[]> {
  const dotClaude = join(repo, '.claude')
  return [
    ...(await skillItems(join(dotClaude, 'skills'), ctx)),
    ...(await settingsItems(join(dotClaude, 'settings.json'), ctx, false)).items,
    ...(await settingsItems(join(dotClaude, 'settings.local.json'), ctx, false)).items,
    ...(await mcpFileItems(join(repo, '.mcp.json'), ctx)),
    ...(await markdownItems(join(repo, 'CLAUDE.md'), ctx, 'claudemd'))
  ]
}

export async function readClaudeAccount(root: string, ctx: ItemContext): Promise<ConfigItem[]> {
  const items: ConfigItem[] = []
  for (const kind of ['skill', 'agent', 'command'] as const) {
    const dir = join(root, `${kind}s`)
    try {
      if (await ownFolder(dir)) {
        items.push(
          ...(await (kind === 'skill' ? skillItems(dir, ctx) : definitionItems(dir, ctx, kind)))
        )
      }
    } catch (error) {
      items.push(
        errorItem(ctx, kind, dir, t('config.unreadable', { path: dir, code: codeOf(error) }))
      )
    }
  }
  return [
    ...items,
    ...(await settingsItems(join(root, 'settings.json'), ctx, true)).items,
    ...(await markdownItems(join(root, 'CLAUDE.md'), ctx, 'claudemd')),
    ...(await mcpFileItems(join(root, '.claude.json'), ctx))
  ]
}

async function ownFolder(path: string): Promise<boolean> {
  const info = await unlessCode('ENOENT', null, lstat(path))
  return info !== null && !info.isSymbolicLink()
}
