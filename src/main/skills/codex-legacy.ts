import { lstat, mkdir, readdir, realpath, rename } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import type { SkillTarget } from '../../shared/types'
import { t } from '../../renderer/src/strings/t'
import { atPath, UNREADABLE, unlessCode } from '../errno'
import { within } from '../path-check'
import { appendSkillActivity } from './activity'
import { recordSkillPlacement } from './library-index'
import { stampedCopies } from './placement-state'

// A copy is reached when a link in any Base target's skills folder, or one level down inside its skill folders,
// resolves to the copy, inside it, or to a folder that holds it; so does another target's folder itself.
const reaches = (reached: ReadonlySet<string>, copy: string): boolean =>
  [...reached].some((path) => within(path, copy) || within(copy, path))

async function addLinkTargets(
  reached: Set<string>,
  folder: string,
  descend: boolean
): Promise<void> {
  const entries = await atPath(
    folder,
    unlessCode(UNREADABLE, [], readdir(folder, { withFileTypes: true }))
  )
  for (const entry of entries) {
    const path = join(folder, entry.name)
    if (entry.isSymbolicLink()) {
      const real = await unlessCode(UNREADABLE, null, realpath(path))
      if (real) reached.add(real)
    } else if (descend && entry.isDirectory()) {
      await addLinkTargets(reached, path, false)
    }
  }
}

async function linkedFolders(targets: readonly SkillTarget[], own: string): Promise<Set<string>> {
  const reached = new Set<string>()
  await addLinkTargets(reached, own, true)
  for (const { scope, skillsDir } of targets) {
    if (scope.kind !== 'base' || skillsDir === own) continue
    const folder = await unlessCode(UNREADABLE, null, realpath(skillsDir))
    if (folder) reached.add(folder)
    await addLinkTargets(reached, skillsDir, true)
  }
  return reached
}

export async function moveLegacyCodexCopies(
  library: string,
  targets: readonly SkillTarget[]
): Promise<void> {
  for (const { skillsDir, legacyDir } of targets) {
    if (!legacyDir) continue
    const linked = await linkedFolders(targets, skillsDir)
    const copies = await stampedCopies(legacyDir)
    for (const { name, folder } of copies) {
      if (dirname(folder) !== legacyDir || basename(folder) !== name) continue
      const real = await unlessCode('ENOENT', null, realpath(folder))
      if (!real || reaches(linked, real)) continue
      try {
        const destination = join(skillsDir, name)
        if (await atPath(destination, unlessCode('ENOENT', null, lstat(destination)))) continue
        await atPath(skillsDir, mkdir(skillsDir, { recursive: true }))
        await atPath(folder, rename(folder, destination))
        await recordSkillPlacement(library, name, skillsDir, true)
        await appendSkillActivity(library, name, 'moved', 'auto-update')
      } catch (error) {
        console.error(t('skills.legacyMoveFailed'), error)
      }
    }
  }
}
