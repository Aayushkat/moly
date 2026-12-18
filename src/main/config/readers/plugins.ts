import { join } from 'node:path'
import { isRecord } from '../../../shared/record'
import { within } from '../../path-check'
import { readJsonObject } from './common'

export interface PluginInstall {
  scope: 'user' | 'project' | 'local'
  installPath: string
  projectPath?: string
  version?: string
  lastUpdated?: number
}

function parseInstall(value: unknown): PluginInstall | null {
  if (!isRecord(value) || typeof value['installPath'] !== 'string') return null
  const scope = value['scope'] ?? 'user'
  const lastUpdated =
    typeof value['lastUpdated'] === 'string' ? Date.parse(value['lastUpdated']) : NaN
  if (scope !== 'user' && scope !== 'project' && scope !== 'local') return null
  return {
    scope,
    installPath: value['installPath'],
    ...(typeof value['projectPath'] === 'string' && { projectPath: value['projectPath'] }),
    ...(typeof value['version'] === 'string' && { version: value['version'] }),
    ...(!Number.isNaN(lastUpdated) && { lastUpdated })
  }
}

export const installedPluginsPath = (claudeRoot: string): string =>
  join(claudeRoot, 'plugins', 'installed_plugins.json')

export async function loadInstalledPlugins(
  claudeRoot: string
): Promise<{ plugins: Record<string, PluginInstall[]>; error: string | null }> {
  const read = await readJsonObject(installedPluginsPath(claudeRoot))
  if ('error' in read) return { plugins: {}, error: read.error }
  if ('missing' in read || !isRecord(read.value['plugins'])) return { plugins: {}, error: null }
  const plugins: Record<string, PluginInstall[]> = {}
  for (const [id, entry] of Object.entries(read.value['plugins'])) {
    const installs = (Array.isArray(entry) ? entry : [entry])
      .map(parseInstall)
      .filter((install): install is PluginInstall => install !== null)
    if (installs.length > 0) plugins[id] = installs
  }
  return { plugins, error: null }
}

export function selectActiveInstall(
  installs: PluginInstall[],
  cwd: string | null
): PluginInstall | null {
  const forCwd = installs.find(
    (install) =>
      install.scope !== 'user' &&
      cwd !== null &&
      install.projectPath !== undefined &&
      within(cwd, install.projectPath)
  )
  return forCwd ?? installs.find((install) => install.scope === 'user') ?? null
}

export function readEnabledPlugins(settingsTexts: (string | null)[]): Map<string, boolean> {
  const enabled = new Map<string, boolean>()
  for (const text of settingsTexts) {
    if (text === null) continue
    let settings: unknown
    try {
      settings = JSON.parse(text)
    } catch {
      continue
    }
    const plugins = isRecord(settings) ? settings['enabledPlugins'] : undefined
    if (Array.isArray(plugins)) {
      for (const id of plugins) if (typeof id === 'string') enabled.set(id, true)
    } else if (isRecord(plugins)) {
      for (const [id, value] of Object.entries(plugins)) {
        if (typeof value === 'boolean') enabled.set(id, value)
      }
    }
  }
  return enabled
}
