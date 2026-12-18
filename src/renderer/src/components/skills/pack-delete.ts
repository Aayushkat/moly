import type { PackDeletionPlan, PackRef, SkillPack } from '../../../../shared/types'
import { withTilde } from '../../../../shared/home-path'
import type { Platform } from '../../../../shared/platform'
import { sizeLabel } from '../../format'
import { plural, t } from '../../strings/t'

export interface DeletionRow {
  label: string
  detail: string
  repository: boolean
}

// Claude brings a synced pack back, so it can only be turned off.
export type DeletablePack = SkillPack & { kind: Exclude<SkillPack['kind'], 'synced'> }

export const isDeletable = (pack: SkillPack): pack is DeletablePack => pack.kind !== 'synced'

export const packRef = ({ kind, source, skills }: SkillPack): PackRef => ({
  kind,
  source,
  skills: skills.map(({ name, path }) => ({ name, path }))
})

const parentOf = (path: string, platform: Platform): string => {
  const cut =
    platform === 'windows'
      ? Math.max(path.lastIndexOf('\\'), path.lastIndexOf('/'))
      : path.lastIndexOf('/')
  return path.slice(0, cut) || '/'
}

// Items in one folder are one row, links apart from folders; a lone folder is named in full.
export function deletionRows(plan: PackDeletionPlan, platform: Platform): DeletionRow[] {
  const groups = new Map<string, PackDeletionPlan['items']>()
  for (const item of plan.items) {
    const key = `${item.link ? 'link' : 'folder'}:${parentOf(item.path, platform)}`
    groups.set(key, [...(groups.get(key) ?? []), item])
  }
  const rows = [...groups.values()].map(([first, ...rest]): DeletionRow => {
    const items = [first, ...rest]
    const size = items.reduce((total, item) => total + item.size, 0)
    const dir = withTilde(parentOf(first.path, platform), plan.home, platform)
    const label =
      items.length === 1 && !first.link
        ? withTilde(first.path, plan.home, platform)
        : plural(first.link ? 'skills.deleteLinks' : 'skills.deleteFolders', items.length, { dir })
    return {
      label,
      detail: size > 0 ? sizeLabel(size) : t('skills.deleteNoSpace'),
      repository: false
    }
  })
  return [
    ...rows,
    ...plan.repositories.map((project) => ({
      label: t('skills.deleteRepository', { project }),
      detail: t('skills.deleteCommit'),
      repository: true
    }))
  ]
}
