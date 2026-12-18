import { readdir, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { t } from '../../renderer/src/strings/t'
import { atPath, unlessCode } from '../errno'
import { isPlainName, within } from '../path-check'
import {
  installedPluginsPath,
  loadInstalledPlugins,
  type PluginInstall
} from '../config/readers/plugins'
import { resolvedPath } from './placement-state'
import { pluginVersions } from './packs'

// A plugin's folder in Claude's plugin cache, which holds every cached version of it; null when
// the folder is missing or leads out of the cache.
export async function pluginCacheFolder(
  claude: string,
  pluginId: string
): Promise<{ plugin: string; folder: string } | null> {
  const at = pluginId.lastIndexOf('@')
  const plugin = pluginId.slice(0, at)
  const marketplace = pluginId.slice(at + 1)
  if (at <= 0 || !isPlainName(plugin) || !isPlainName(marketplace))
    throw new Error(t('skills.pluginUnknown', { id: pluginId }))
  const cache = join(claude, 'plugins', 'cache')
  const folder = join(cache, marketplace, plugin)
  const [cacheReal, folderReal] = await Promise.all([resolvedPath(cache), resolvedPath(folder)])
  if (cacheReal === null || folderReal === null || !within(folderReal, cacheReal)) return null
  return { plugin, folder }
}

function recordedSwitchTime(installs: PluginInstall[]): number | null {
  const recorded = installs.flatMap((install) => install.lastUpdated ?? [])
  return recorded.length > 0 ? Math.max(...recorded) : null
}

// Moves the cached versions of a plugin that no install uses to the Trash, and returns how many.
// A session keeps running from the version it started with, so while a Claude process older than
// the latest switch of any install runs, the old versions stay. The switch time is the newest
// recorded lastUpdated across the plugin's installs, else the modified time of
// installed_plugins.json; the folder's age says nothing after a downgrade.
export async function freeOldPluginVersions(
  claude: string,
  pluginId: string,
  trash: (path: string) => Promise<void>,
  claudeStarts: () => Promise<number[]>
): Promise<number> {
  const { plugins, error } = await loadInstalledPlugins(claude)
  if (error !== null) throw new Error(error)
  const installs = Object.hasOwn(plugins, pluginId) ? plugins[pluginId] : undefined
  const found = await pluginCacheFolder(claude, pluginId)
  if (!installs) throw new Error(t('skills.pluginUnknown', { id: pluginId }))
  if (found === null) return 0
  const { plugin, folder } = found
  const cached = (
    await atPath(folder, unlessCode('ENOENT', [], readdir(folder, { withFileTypes: true })))
  )
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith('.'))
    .map((entry) => entry.name)
  const versions = pluginVersions(installs, cached)
  const old = versions?.old ?? []
  if (versions === null || old.length === 0) return 0
  const file = installedPluginsPath(claude)
  const since = recordedSwitchTime(installs) ?? (await atPath(file, stat(file))).mtimeMs
  if ((await claudeStarts()).some((start) => start < since))
    throw new Error(t('skills.tidyFreeInUse', { pack: plugin }))
  for (const version of old) await trash(join(folder, version))
  return old.length
}
