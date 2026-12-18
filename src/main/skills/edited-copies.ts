import { messageOf } from '../../shared/errors'
import { isUtf8 } from 'node:buffer'
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { lstat, readlink, rename, rm, readdir } from 'node:fs/promises'
import { join, relative } from 'node:path'
import type { PlacementState, SkillFileEdit, SkillRefreshResult } from '../../shared/types'
import { t } from '../../renderer/src/strings/t'
import { cpTree, walk, type WalkEntry } from '../config/fs-safe'
import { atPath } from '../errno'
import { writeAtomically } from '../atomic-write'
import { appendSkillActivity } from './activity'
import { hashSkillFolder, isIgnoredSkillEntry, STAMP_FILE } from './content-hash'
import { classifyPlacement, placementPath, stampContent } from './placement-state'
import { validateSkillName, refreshSkill, trash, untrash, rollbackFailed } from './placement'
import { removeTree, withTempDir, writableFolders } from './tree'
import {
  libraryEntry,
  libraryFolder,
  readLibraryIndex,
  skillFolder,
  writeLibraryIndex
} from './library-index'
import { SKILL_MARKERS } from './discover'
import { readSkillMeta } from './skill-meta'

async function editedCopyState(
  library: string,
  name: string,
  target: string
): Promise<PlacementState> {
  validateSkillName(name)
  const folder = await libraryFolder(library, name)
  await skillFolder(await placementPath(target, name))
  return classifyPlacement(target, name, await hashSkillFolder(folder))
}

const PREVIEW_LIMIT = 1024 * 1024

type FileFacts = { digest: string; text: string; mode: boolean; type: WalkEntry['type'] }

async function readEntries(folder: string): Promise<Map<string, FileFacts>> {
  const result = new Map<string, FileFacts>()
  const entries = await atPath(
    folder,
    walk(folder, {
      maxDepth: Infinity,
      skip: isIgnoredSkillEntry
    })
  )
  for (const file of entries) {
    const path = relative(folder, file.path)
    if (file.type === 'dir' || path === STAMP_FILE) continue
    const info = await atPath(file.path, lstat(file.path))
    const hash = createHash('sha256')
    if (file.type === 'symlink') {
      const link = await atPath(file.path, readlink(file.path))
      result.set(path, {
        digest: hash.update(link).digest('hex'),
        text: t('skills.diffLink', { path: link }),
        mode: false,
        type: file.type
      })
      continue
    }
    let size = 0
    const chunks: Buffer[] = []
    await atPath(
      file.path,
      (async () => {
        for await (const chunk of createReadStream(file.path)) {
          size += chunk.length
          hash.update(chunk)
          if (size <= PREVIEW_LIMIT) chunks.push(chunk)
          else chunks.length = 0
        }
      })()
    )
    const digest = hash.digest('hex')
    const content = Buffer.concat(chunks)
    const text =
      size > PREVIEW_LIMIT
        ? t('skills.diffTooLarge', { path, size, hash: digest })
        : content.includes(0) || !isUtf8(content)
          ? t('skills.diffBinary', { hash: digest })
          : content.toString('utf8')
    result.set(path, {
      digest,
      text,
      mode: file.type === 'file' && (info.mode & 0o100) !== 0,
      type: file.type
    })
  }
  return result
}

export async function readSkillEdits(
  library: string,
  name: string,
  target: string
): Promise<SkillFileEdit[]> {
  const state = await editedCopyState(library, name, target)
  if (state === 'current') return []
  if (state !== 'edited') throw new Error(t('skills.editChanged'))
  const before = await readEntries(join(library, name))
  const after = await readEntries(await placementPath(target, name))
  return [...new Set([...before.keys(), ...after.keys()])].sort().flatMap((path) => {
    const a = before.get(path),
      b = after.get(path)
    if (a && b && a.digest === b.digest && a.mode === b.mode && a.type === b.type) return []
    return [
      {
        path,
        before: a?.text ?? null,
        after: b?.text ?? null,
        beforeMode: a?.mode ?? false,
        afterMode: b?.mode ?? false
      }
    ]
  })
}

export async function saveSkillEdits(
  library: string,
  name: string,
  target: string,
  targets: string[]
): Promise<SkillRefreshResult> {
  if ((await editedCopyState(library, name, target)) !== 'edited')
    throw new Error(t('skills.editChanged'))
  const index = await readLibraryIndex(library)
  const entry = libraryEntry(index, name)
  const source = await placementPath(target, name)
  const originalHash = await hashSkillFolder(source)
  const destination = join(library, name)
  return withTempDir(library, '.edited-', async (stage) => {
    const copy = join(stage, name)
    const { skipped } = await atPath(source, cpTree(source, copy))
    if (skipped.length) throw new Error(t('skills.editSkipped', { paths: skipped.join(', ') }))
    await writableFolders(copy)
    const stamp = join(copy, STAMP_FILE)
    await atPath(stamp, rm(stamp, { force: true }))
    const entries = await atPath(copy, readdir(copy, { withFileTypes: true }))
    const marker = SKILL_MARKERS.find((name) =>
      entries.some((entry) => entry.isFile() && entry.name === name)
    )
    const meta = await readSkillMeta(copy, join(source, marker ?? SKILL_MARKERS[0]))
    if (!meta.ok) throw new Error(meta.error)
    if (meta.name !== name)
      throw new Error(t('skills.editNameChanged', { name, editedName: meta.name }))
    const hash = await hashSkillFolder(copy)
    if (hash !== originalHash || (await hashSkillFolder(source)) !== originalHash)
      throw new Error(t('skills.editChanged'))
    const backup = await trash(destination, library)
    try {
      await atPath(destination, rename(copy, destination))
      index.skills[name] = { ...entry, hash }
      await writeLibraryIndex(library, index)
    } catch (error) {
      try {
        await removeTree(destination)
        await untrash(backup, destination)
      } catch (rollbackError) {
        throw rollbackFailed(error, rollbackError, backup)
      }
      throw error
    }
    const result = await refreshSkill(
      library,
      name,
      [...new Set(targets)].filter((dir) => dir !== target)
    )
    try {
      if ((await hashSkillFolder(source)) !== originalHash) result.edited.push(source)
      else await writeAtomically(join(source, STAMP_FILE), stampContent(name, hash, hash))
    } catch (error) {
      result.failed.push({
        path: source,
        message: messageOf(error)
      })
    }
    await appendSkillActivity(library, name, 'updated')
    return result
  })
}
