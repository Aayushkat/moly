import { messageOf } from '../../shared/errors'
import { lstat } from 'node:fs/promises'
import { join } from 'node:path'
import type {
  AgentKind,
  ForeignSkill,
  SkillActivityPlace,
  SkillAdoptionResult,
  SkillPlacementResult,
  SkillTarget
} from '../../shared/types'
import { t } from '../../renderer/src/strings/t'
import { atPath } from '../errno'
import { writeAtomically } from '../atomic-write'
import { appendSkillActivity } from './activity'
import { addSkills } from './import-skills'
import { readLibraryIndex, writeLibraryIndex } from './library-index'
import { readForeignSkills } from './foreign-skills'
import { removeTree } from './tree'
import { hashSkillFolder, STAMP_FILE } from './content-hash'
import { classifySkillFolder, stampContent } from './placement-state'
import { placeSkill, validateSkillName } from './placement'

// A skill none of whose copies could be stamped must not stay in the library on its own.
async function takeBack(library: string, name: string): Promise<void> {
  await removeTree(join(library, name))
  const index = await readLibraryIndex(library)
  delete index.skills[name]
  await writeLibraryIndex(library, index)
}

export type AdoptCopy = ForeignSkill & { dir: string }

export async function scanAdoptCopies(
  dirs: readonly string[],
  siblingsOf: (dir: string) => readonly SkillTarget[],
  vendorOf: (dir: string) => AgentKind
): Promise<AdoptCopy[]> {
  const copies: AdoptCopy[] = []
  for (const dir of new Set(dirs)) {
    for (const skill of (
      await readForeignSkills(dir, vendorOf(dir), {}, undefined, siblingsOf(dir))
    ).foreign)
      copies.push({ ...skill, dir })
  }
  return copies
}

export async function adoptSkill(
  library: string,
  target: string,
  key: string,
  targets: string[],
  siblingsOf: (dir: string) => readonly SkillTarget[],
  placeOf: (dir: string) => SkillActivityPlace | undefined,
  vendorOf: (dir: string) => AgentKind,
  scanned?: readonly AdoptCopy[]
): Promise<SkillAdoptionResult> {
  const copies = scanned ?? (await scanAdoptCopies([target, ...targets], siblingsOf, vendorOf))
  const source = copies.find((skill) => skill.dir === target && skill.key === key)
  if (!source?.hash) throw new Error(t('skills.adoptUnavailable'))
  validateSkillName(source.name)
  const index = await readLibraryIndex(library)
  if (Object.hasOwn(index.skills, source.name)) return { kind: 'exists', name: source.name }
  const matching = copies.filter(
    (skill) => skill.name === source.name && skill.hash === source.hash
  )
  const selected = matching.filter(
    (skill) =>
      skill ===
      (matching.find(
        (copy) => copy.dir === skill.dir && copy.path === join(copy.dir, source.name)
      ) ?? matching.find((copy) => copy.dir === skill.dir))
  )
  const different = copies
    .filter((skill) => skill.name === source.name && !selected.includes(skill))
    .map((skill) => skill.path)
  const { skipped } = await addSkills(
    library,
    { kind: 'folder', location: source.path },
    [source.name],
    [],
    {},
    { adoptedFrom: source.path }
  )
  const adopted = await readLibraryIndex(library)
  const hash = adopted.skills[source.name].hash
  const result: SkillAdoptionResult = {
    kind: 'adopted',
    name: source.name,
    placements: [],
    different,
    skipped,
    failed: []
  }
  if ((await hashSkillFolder(source.path)) !== source.hash) {
    result.failed = matching.map((skill) => ({
      path: skill.path,
      message: t('skills.adoptChanged', { path: skill.path })
    }))
    await takeBack(library, source.name)
    return result
  }
  for (const skill of selected) {
    try {
      if (
        !(await atPath(skill.path, lstat(skill.path))).isDirectory() ||
        (await classifySkillFolder(skill.path, source.name)) !== 'foreign' ||
        (await hashSkillFolder(skill.path)) !== source.hash
      )
        throw new Error(t('skills.adoptChanged', { path: skill.path }))
      await atPath(
        skill.path,
        writeAtomically(join(skill.path, STAMP_FILE), stampContent(source.name, hash, source.hash))
      )
      result.placements.push(skill.path)
    } catch (error) {
      result.failed.push({
        path: skill.path,
        message: messageOf(error)
      })
    }
  }
  const placed = selected.filter((skill) => result.placements.includes(skill.path))
  if (!placed.length) {
    await takeBack(library, source.name)
    return result
  }
  adopted.skills[source.name].placements = placed.map((skill) => skill.dir)
  await writeLibraryIndex(library, adopted)
  for (const skill of placed)
    await appendSkillActivity(library, source.name, 'turned-on', 'user', placeOf(skill.dir))
  return result
}

export async function replaceForeignSkill(
  library: string,
  target: string,
  key: string,
  placeOf: (dir: string) => SkillActivityPlace | undefined,
  vendor: AgentKind,
  siblings: readonly SkillTarget[]
): Promise<SkillPlacementResult> {
  const skill = (await readForeignSkills(target, vendor, {}, undefined, siblings)).foreign.find(
    (skill) => skill.key === key
  )
  if (!skill) throw new Error(t('skills.adoptUnavailable'))
  const result = await placeSkill(library, skill.name, target, {
    replace: true,
    destination: skill.path
  })
  if (result.state === 'current')
    await appendSkillActivity(library, skill.name, 'turned-on', 'user', placeOf(target))
  return result
}
