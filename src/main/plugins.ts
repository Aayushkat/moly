import { join } from 'node:path'
import type { InstalledPlugin, PluginOverlay } from '../shared/types'
import { t } from '../renderer/src/strings/t'
import { paths } from './paths'
import { isRecord } from '../shared/record'
import { readTextFile, parseObject } from './config/readers/common'
import { readEnabledPlugins } from './config/readers/plugins'

async function readPluginJson(
  file: string
): Promise<{ text: string; value: Record<string, unknown> } | null> {
  const read = await readTextFile(file)
  if ('missing' in read) return null
  const parsed = 'text' in read ? parseObject(read.text, file) : read
  if ('error' in parsed || !('text' in read))
    throw new Error(t('errors.plugins.configReadFailed', { path: file }))
  return { text: read.text, value: parsed.value }
}

async function readInstalledIds(file: string): Promise<string[]> {
  const read = await readPluginJson(file)
  if (read === null) return []
  const plugins = read.value['plugins'] ?? {}
  if (!isRecord(plugins)) throw new Error(t('errors.plugins.configReadFailed', { path: file }))
  return Object.keys(plugins)
}

export async function listInstalledPlugins(
  base: string = paths.claudeBase()
): Promise<InstalledPlugin[]> {
  const [ids, enabled] = await Promise.all([
    readInstalledIds(join(base, 'plugins/installed_plugins.json')),
    readPluginJson(join(base, 'settings.json')).then((read) =>
      readEnabledPlugins([read?.text ?? null])
    )
  ])
  return ids.map((id) => ({ id, enabledInBase: enabled.get(id) === true }))
}

export function validateOverlay(overlay: PluginOverlay, installedIds: string[]): PluginOverlay {
  for (const id of [...overlay.disabled, ...overlay.enabled]) {
    if (!installedIds.includes(id)) throw new Error(t('errors.plugins.unknownId', { id }))
  }
  for (const id of overlay.enabled) {
    if (overlay.disabled.includes(id)) throw new Error(t('errors.plugins.conflictingId', { id }))
  }
  return overlay
}

export function withPlugin(overlay: PluginOverlay, id: string, on: boolean): PluginOverlay {
  const others = (ids: string[]): string[] => ids.filter((other) => other !== id)
  return {
    disabled: on ? others(overlay.disabled) : [...others(overlay.disabled), id],
    enabled: on ? [...others(overlay.enabled), id] : others(overlay.enabled)
  }
}
