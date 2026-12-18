import type { InstalledPlugin, Space } from '../shared/types'
import { t } from '../renderer/src/strings/t'
import { setRootsFor } from './config/own-set'
import { listInstalledPlugins } from './plugins'

// A space with its own set launches with that set's plugins; any other with ~/.claude's.
export async function pluginsOfSpace(space: Space): Promise<InstalledPlugin[]> {
  if (space.configMode !== 'own') return listInstalledPlugins()
  const roots = setRootsFor(space)
  if (roots === null) throw new Error(t('isolatedSpace.noOwnSet'))
  return listInstalledPlugins(roots.claude)
}
