import { join } from 'node:path'
import { t } from '../../renderer/src/strings/t'
import { readTextFile } from '../config/readers/common'
import { parseFrontmatter } from '../config/readers/frontmatter'
import { SKILL_MARKERS } from './discover'

export type SkillMeta =
  | {
      ok: true
      name: string
      description: string
      compatibility: string | null
      text: string
      marker: string
    }
  | { ok: false; error: string }

export async function readSkillMeta(folder: string, displayPath?: string): Promise<SkillMeta> {
  for (const marker of SKILL_MARKERS) {
    const file = join(folder, marker)
    const path = displayPath ?? file
    const read = await readTextFile(file, undefined, path)
    if ('missing' in read) continue
    if ('error' in read) return { ok: false, error: read.error }
    const front = parseFrontmatter(read.text)
    if (!front.present) return { ok: false, error: t('skills.frontmatterAbsent', { path }) }
    if (front.malformed) return { ok: false, error: t('skills.frontmatterBroken', { path }) }
    if (!front.name)
      return { ok: false, error: t('skills.frontmatterNoField', { path, field: 'name' }) }
    if (!front.description)
      return {
        ok: false,
        error: t('skills.frontmatterNoField', { path, field: 'description' })
      }
    return {
      ok: true,
      name: front.name,
      description: front.description,
      compatibility: front.compatibility,
      text: read.text,
      marker
    }
  }
  return {
    ok: false,
    error: t('config.unreadable', {
      path: displayPath ?? join(folder, SKILL_MARKERS[0]),
      code: 'ENOENT'
    })
  }
}
