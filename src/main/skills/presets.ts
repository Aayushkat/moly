import { messageOf } from '../../shared/errors'
import { lstat } from 'node:fs/promises'
import { join } from 'node:path'
import type {
  PresetResult,
  SkillActivityPlace,
  SkillFlowKind,
  SkillPreset,
  SkillTarget
} from '../../shared/types'
import { t, type StringKey } from '../../renderer/src/strings/t'
import { atPath, unlessCode } from '../errno'
import { hashSkillFolder } from './content-hash'
import { appendSkillActivity } from './activity'
import {
  readLibraryIndex,
  recordSkillPlacement,
  skillPresetSchema,
  writeLibraryIndex
} from './library-index'
import { placeSkill, removeSkill, validateSkillName } from './placement'
import { classifySkillFolder, linkedCopy, placementPath } from './placement-state'

type SkillSetKey = 'presets' | 'skillFlows'
type SkillSetStrings = { invalid: StringKey; nameExists: StringKey }

export async function saveSkillSet(
  library: string,
  key: SkillSetKey,
  set: SkillPreset,
  strings: SkillSetStrings,
  extra: { kind?: SkillFlowKind } = {}
): Promise<void> {
  const index = await readLibraryIndex(library)
  const name = skillPresetSchema.safeParse(set).success ? set.name.trim() : ''
  if (!name || name.length > 80 || set.id.length > 100) throw new Error(t(strings.invalid))
  for (const skill of set.skills) validateSkillName(skill)
  const sets = index[key] ?? []
  if (sets.some((s) => s.id !== set.id && s.name.trim().toLowerCase() === name.toLowerCase()))
    throw new Error(t(strings.nameExists))
  const saved = {
    id: set.id,
    name,
    skills: [...new Set(set.skills)].filter((skill) => Object.hasOwn(index.skills, skill)),
    ...extra
  }
  index[key] = sets.some((s) => s.id === set.id)
    ? sets.map((s) => (s.id === set.id ? saved : s))
    : [...sets, saved]
  await writeLibraryIndex(library, index)
}

export async function deleteSkillSet(library: string, key: SkillSetKey, id: string): Promise<void> {
  const index = await readLibraryIndex(library)
  index[key] = (index[key] ?? []).filter((s) => s.id !== id)
  await writeLibraryIndex(library, index)
}

export const savePreset = (library: string, preset: SkillPreset): Promise<void> =>
  saveSkillSet(library, 'presets', preset, {
    invalid: 'presets.invalid',
    nameExists: 'presets.nameExists'
  })

export const deletePreset = (library: string, id: string): Promise<void> =>
  deleteSkillSet(library, 'presets', id)

export async function reorderPresets(library: string, ids: string[]): Promise<void> {
  const index = await readLibraryIndex(library)
  const presets = index.presets ?? []
  if (
    ids.length !== presets.length ||
    new Set(ids).size !== ids.length ||
    ids.some((id) => !presets.some((p) => p.id === id))
  )
    throw new Error(t('presets.reorderInvalid'))
  index.presets = [...presets].sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id))
  await writeLibraryIndex(library, index)
}

export async function applyPreset(
  library: string,
  id: string,
  dirs: string[],
  enabled: boolean,
  options: PlacementOptions = {}
): Promise<PresetResult> {
  const index = await readLibraryIndex(library)
  const preset = index.presets?.find((p) => p.id === id)
  if (!preset) throw new Error(t('presets.missing'))
  return setSkillPlacements(library, preset.skills, dirs, enabled, options)
}

export interface PlacementOptions {
  forget?: (name: string) => void
  siblingsOf?: (dir: string) => readonly SkillTarget[]
  placeOf?: (dir: string) => SkillActivityPlace | undefined
}

export async function setSkillPlacements(
  library: string,
  names: string[],
  dirs: string[],
  enabled: boolean,
  { forget = () => {}, siblingsOf = () => [], placeOf = () => undefined }: PlacementOptions = {}
): Promise<PresetResult> {
  for (const name of names) validateSkillName(name)
  const result: PresetResult = { changed: 0, skipped: 0, kept: 0, failed: [] }
  const ordered: { dir: string; name: string; folder: string }[] = []
  for (const dir of new Set(dirs)) {
    for (const name of new Set(names)) {
      try {
        const path = await placementPath(dir, name)
        const linked = await linkedCopy(path, siblingsOf(dir))
        const pair = { dir, name, folder: linked?.folder ?? path }
        // A copy is not removed while a link points at it, so links go first.
        if (!enabled && linked) ordered.unshift(pair)
        else ordered.push(pair)
      } catch (error) {
        result.failed.push({ path: join(dir, name), message: messageOf(error) })
      }
    }
  }
  for (const { dir, name, folder } of ordered) {
    try {
      const source = join(library, name)
      const info = await atPath(source, unlessCode('ENOENT', null, lstat(source)))
      const hash = info?.isDirectory() ? await hashSkillFolder(source) : undefined
      const before = await classifySkillFolder(folder, name, hash)
      if (before === 'foreign') {
        result.skipped++
        continue
      }
      if (before === 'edited') {
        result.kept++
        continue
      }
      if (enabled ? before !== 'absent' : before === 'absent') continue
      const placed = enabled
        ? await placeSkill(library, name, dir)
        : await removeSkill(name, dir, false, library, { siblings: siblingsOf(dir) })
      if (placed.state === (enabled ? 'current' : 'absent')) {
        result.changed++
        await recordSkillPlacement(library, name, dir, enabled)
        forget(name)
        await appendSkillActivity(
          library,
          name,
          enabled ? 'turned-on' : 'turned-off',
          'user',
          placeOf(dir)
        )
      } else if (placed.state === 'foreign') result.skipped++
      else if (placed.state === 'edited') result.kept++
    } catch (error) {
      result.failed.push({ path: join(dir, name), message: messageOf(error) })
    }
  }
  return result
}
