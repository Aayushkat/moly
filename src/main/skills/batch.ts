import { messageOf } from '../../shared/errors'
import { randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { copyFile, lstat, mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { t } from '../../renderer/src/strings/t'
import { cpTree, walk } from '../config/fs-safe'
import { atPath } from '../errno'
import {
  libraryEntry,
  libraryFolder,
  readLibraryIndex,
  writeLibraryIndex,
  type LibraryIndex
} from './library-index'
import { appendSkillActivity } from './activity'
import {
  classifySkillFolder,
  linkedCopy,
  linkedFrom,
  placementPath,
  stampedCopies
} from './placement-state'
import { trash, untrash, validateSkillName } from './placement'
import { withTempDir } from './tree'
import { writeSkillZip, ZipTooLarge } from './sources/zip-write'
import type { SkillTarget } from '../../shared/types'

function selection(index: LibraryIndex, names: string[]): string[] {
  if (!names.length) throw new Error(t('skillBatch.empty'))
  for (const name of names) {
    validateSkillName(name)
    libraryEntry(index, name)
  }
  return [...new Set(names)]
}
function tagName(value: string): string {
  const tag = value.trim()
  if (
    tag.length > 80 ||
    /[\p{Cc}\p{Cf}]/u.test(tag) ||
    !/[^\p{White_Space}\p{Default_Ignorable_Code_Point}\p{M}\u2800]/u.test(tag)
  )
    throw new Error(t('skillBatch.invalidTag'))
  return tag
}
export async function tagSkills(library: string, names: string[], value: string): Promise<void> {
  const index = await readLibraryIndex(library)
  const selected = selection(index, names)
  const tag = tagName(value)
  for (const name of selected)
    index.skills[name].tags = [...new Set([...index.skills[name].tags, tag])]
  await writeLibraryIndex(library, index)
}
export async function renameSkillTag(
  library: string,
  old: string,
  value: string | null
): Promise<void> {
  const index = await readLibraryIndex(library)
  const tag = value === null ? null : tagName(value)
  for (const entry of Object.values(index.skills)) {
    entry.tags = [
      ...new Set(
        entry.tags.flatMap((current) => (current === old ? (tag === null ? [] : [tag]) : [current]))
      )
    ]
  }
  await writeLibraryIndex(library, index)
}
export async function removeLibrarySkills(
  library: string,
  names: string[],
  dirs: string[],
  siblingsOf: (dir: string) => readonly SkillTarget[],
  afterChange?: () => void | Promise<void>
): Promise<void> {
  const index = await readLibraryIndex(library)
  const selected = selection(index, names)
  const removals: { name: string; source: string; copies: { path: string; dir: string }[] }[] = []
  const seen = new Set<string>()
  for (const name of selected) {
    const copies: { path: string; dir: string }[] = []
    const links = new Set<string>()
    for (const dir of new Set([...dirs, ...(index.skills[name].placements ?? [])])) {
      const path = await placementPath(dir, name)
      const linked = await linkedCopy(path, siblingsOf(dir))
      const state = await classifySkillFolder(linked?.folder ?? path, name)
      if (state === 'foreign') throw new Error(t('skillBatch.foreign', { path }))
      // Links leave before the copies they point at, so no step leaves a link dangling.
      if (linked) {
        links.add(path)
        copies.unshift({ path, dir })
      }
      const paths = (await stampedCopies(dir))
        .filter((copy) => copy.name === name)
        .map((copy) => copy.folder)
      for (const path of paths) {
        if (seen.has(path)) continue
        seen.add(path)
        copies.push({ path, dir })
      }
    }
    for (const { path, dir } of copies) {
      const linker = links.has(path) ? null : await linkedFrom(path, siblingsOf(dir), links)
      if (linker) {
        const detail = t('skills.linkedFrom', { vendor: t(`vendor.${linker}`) })
        throw new Error(t('skillBatch.removeFailed', { name, path, detail }))
      }
    }
    removals.push({ name, source: await libraryFolder(library, name), copies })
  }
  const indexBefore = structuredClone(index)
  const moved: { path: string; destination: string }[] = []
  let failedName: string | null = null
  let failedPath = library
  try {
    for (const { name, source, copies } of removals) {
      failedName = name
      for (const { path, dir } of [...copies, { path: source, dir: library }]) {
        failedPath = path
        const destination = await trash(path, dir)
        moved.push({ path, destination })
      }
    }
    for (const name of selected) {
      delete index.skills[name]
      index.presets = index.presets?.map((preset) => ({
        ...preset,
        skills: preset.skills.filter((skill) => skill !== name)
      }))
      index.skillFlows = index.skillFlows?.map((flow) => ({
        ...flow,
        skills: flow.skills.filter((skill) => skill !== name)
      }))
    }
    failedName = null
    failedPath = library
    await writeLibraryIndex(library, index)
  } catch (cause) {
    const failures: string[] = []
    const restore = async (work: () => Promise<void>): Promise<void> => {
      try {
        await work()
      } catch (error) {
        failures.push(messageOf(error))
      }
    }
    for (const { path, destination } of moved.reverse()) {
      await restore(() => untrash(destination, path))
    }
    await restore(() => atPath(library, writeLibraryIndex(library, indexBefore)))
    const detail = messageOf(cause)
    const message =
      failedName === null
        ? t('skillBatch.removeFailedAt', { path: failedPath, detail })
        : t('skillBatch.removeFailed', { name: failedName, path: failedPath, detail })
    throw new Error(
      failures.length
        ? t('skillBatch.restoreFailed', { detail: message, restored: failures.join(' ') })
        : message,
      { cause }
    )
  }
  await afterChange?.()
  for (const name of selected) await appendSkillActivity(library, name, 'removed')
}

async function exportWork<T>(work: Promise<T>): Promise<T> {
  try {
    return await work
  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError') throw error
    if (error instanceof ZipTooLarge)
      throw new Error(t('skillBatch.exportTooLarge'), { cause: error })
    throw new Error(
      t('skillBatch.exportFailed', {
        detail: messageOf(error)
      }),
      { cause: error }
    )
  }
}

export async function exportSkillZip(
  library: string,
  names: string[],
  downloads: string,
  signal?: AbortSignal
): Promise<string> {
  const selected = selection(await readLibraryIndex(library), names)
  return withTempDir(tmpdir(), 'moly-export-', async (stage) => {
    const content = join(stage, 'content')
    await atPath(content, mkdir(content))
    for (const name of selected) {
      const source = join(library, name)
      if (
        !(await atPath(source, lstat(source))).isDirectory() ||
        (await exportWork(walk(source, { maxDepth: Infinity }))).some(
          (entry) => entry.type === 'symlink'
        )
      ) {
        throw new Error(t('skillBatch.exportUnsafe', { name }))
      }
      const result = await exportWork(cpTree(source, join(content, name)))
      if (result.skipped.length) throw new Error(t('skillBatch.exportUnsafe', { name }))
    }
    const archive = join(stage, 'skills.zip')
    await exportWork(writeSkillZip(archive, content, selected, signal))
    await atPath(downloads, mkdir(downloads, { recursive: true }))
    const destination = join(downloads, `skills-${randomUUID()}.zip`)
    await atPath(destination, copyFile(archive, destination, constants.COPYFILE_EXCL))
    return destination
  })
}
