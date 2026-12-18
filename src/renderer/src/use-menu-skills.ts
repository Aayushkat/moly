import { useEffect, useMemo, useState } from 'react'
import type { InstalledPlugin, SkillsSnapshot, SkillUsage } from '../../shared/types'
import type { PlaceWorld } from './components/skills/places'
import { placeSkills, type MenuPlace, type MenuSkill } from './skill-menu'
import { showActionError } from './store'
import { t } from './strings/t'

interface SkillsData {
  snapshot: SkillsSnapshot | null
  usage: SkillUsage | null
  plugins: InstalledPlugin[]
  setPlugins: PlaceWorld['setPlugins']
}

// Reads the caches Moly keeps on disk and the installed plugins, never the skill folders; no saved scan means
// no skills turned on yet. Returns null until the read ends.
export function useMenuSkills(
  sessionId: string,
  place: MenuPlace,
  { spaces, projects }: Pick<PlaceWorld, 'spaces' | 'projects'>
): MenuSkill[] | null {
  const [data, setData] = useState<SkillsData | null>(null)
  const { agent, projectId, spaceId } = place
  const ownSet = spaces.find(({ id }) => id === spaceId)?.configMode === 'own'
  useEffect(() => {
    let active = true
    let pluginsFailed = false
    const readPlugins = (spaceId?: string): Promise<InstalledPlugin[]> =>
      window.moly.listPlugins(spaceId).catch(() => {
        pluginsFailed = true
        return []
      })
    Promise.all([
      window.moly.peekSkillsCache(),
      window.moly.readSkillUsageCache(),
      readPlugins(),
      ownSet && spaceId ? readPlugins(spaceId).then((list) => ({ [spaceId]: list })) : {}
    ]).then(
      ([snapshot, usage, plugins, setPlugins]) => {
        if (!active) return
        setData({ snapshot, usage, plugins, setPlugins })
        if (pluginsFailed) showActionError(sessionId, t('skills.pluginsFailed'))
      },
      () => {
        if (!active) return
        setData({ snapshot: null, usage: null, plugins: [], setPlugins: {} })
        showActionError(sessionId, t('skills.loadFailed'))
      }
    )
    return () => {
      active = false
    }
  }, [sessionId, spaceId, ownSet])
  return useMemo(() => {
    if (!data) return null
    const { snapshot, usage, plugins, setPlugins } = data
    if (!snapshot) return []
    const world: PlaceWorld = {
      scopes: snapshot.scopes,
      packs: snapshot.packs,
      skills: snapshot.skills,
      spaces,
      projects,
      plugins,
      setPlugins
    }
    return placeSkills(world, usage, { agent, projectId, spaceId })
  }, [data, agent, projectId, spaceId, spaces, projects])
}
