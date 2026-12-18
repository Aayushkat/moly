import { access, constants, lstat, readdir, readlink, rename, stat } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { canRenamePack, type SkillCopyName } from '../../shared/types'
import { t } from '../../renderer/src/strings/t'
import { atPath, fileFailed, isPermissionDenied, unlessCode } from '../errno'
import { writeAtomically } from '../atomic-write'
import { linkShared, unlinkShared } from '../shared-link'
import { isPlainName } from '../path-check'
import { readSkillPacks, type PackRoots } from './pack-scan'
import { resolvedPath } from './placement-state'
import { readSkillMeta, type SkillMeta } from './skill-meta'
import { checkSkillFormat, SkillFormatRefusal } from './skill-format'

const FRONTMATTER = /^(\uFEFF?---\r?\n)([\s\S]*?)(\r?\n---)/
// The field runs over every following indented line, and over blank lines only when an indented
// line comes after them, so block, folded and multi-line scalars are replaced whole.
const NAME_FIELD = /^name:[^\r\n]*(?:(?:\r?\n[ \t]*)*\r?\n[ \t]+\S[^\r\n]*)*/m
const PLAIN_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*$/

export function withSkillName(text: string, name: string): string {
  const block = FRONTMATTER.exec(text)
  if (!block || !NAME_FIELD.test(block[2])) throw new Error(t('skills.renameFailed'))
  const value = PLAIN_NAME.test(name) ? name : JSON.stringify(name)
  const front = block[2].replace(NAME_FIELD, () => `name: ${value}`)
  return block[1] + front + block[3] + text.slice(block[0].length)
}

// Only a real folder of a pack Moly may rename is ever touched; the path comes from the renderer.
async function renamableCopy(roots: PackRoots, path: string): Promise<void> {
  const { packs } = await readSkillPacks(roots)
  const pack = packs.find((pack) => pack.skills.some((skill) => skill.path === path))
  const skill = pack?.skills.find((skill) => skill.path === path)
  const info = await atPath(path, unlessCode('ENOENT', null, lstat(path)))
  if (!pack || !skill || !canRenamePack(pack.kind) || !info?.isDirectory())
    throw new Error(t('skills.renameNotAllowed'))
  if (skill.fromLibrary) throw new Error(t('skills.renameLibraryCopy', { name: skill.name }))
}

async function readMeta(path: string): Promise<Extract<SkillMeta, { ok: true }>> {
  const meta = await readSkillMeta(path)
  if (!meta.ok) throw new Error(meta.error)
  return meta
}

// Links in the Claude and agents skills folders that lead to the copy, such as skills.sh's link
// from ~/.claude/skills into ~/.agents/skills.
async function linksTo(roots: PackRoots, real: string): Promise<string[]> {
  const links: string[] = []
  for (const dir of [join(roots.claude, 'skills'), join(roots.agents, 'skills')]) {
    const entries = await atPath(
      dir,
      unlessCode('ENOENT', [], readdir(dir, { withFileTypes: true }))
    )
    for (const entry of entries) {
      const path = join(dir, entry.name)
      if (entry.isSymbolicLink() && (await resolvedPath(path)) === real) links.push(path)
    }
  }
  return links
}

function notWritable(folder: string, error: unknown): Error {
  return isPermissionDenied(error)
    ? new Error(t('skills.renameNotWritable', { folder }), { cause: error })
    : fileFailed(folder, error)
}

// Returns the step that puts the link back where it was.
async function moveLink(link: string, from: string, folder: string): Promise<() => Promise<void>> {
  const target = await atPath(link, readlink(link))
  const moved =
    basename(target) === basename(from)
      ? join(dirname(target), folder)
      : join(dirname(from), folder)
  const next = join(dirname(link), folder)
  await atPath(dirname(link), linkShared(moved, next, 'folder'), notWritable)
  try {
    await unlinkShared(link)
  } catch (error) {
    await unlinkShared(next)
    throw notWritable(dirname(link), error)
  }
  return async () => {
    await linkShared(target, link, 'folder')
    await unlinkShared(next)
  }
}

// Every folder the copy or a link to it moves into is checked free and writable before anything
// moves, and a failure after that puts back what already moved, so a rename either happens whole
// or not at all.
async function moveCopy(
  roots: PackRoots,
  path: string,
  meta: Extract<SkillMeta, { ok: true }>,
  to: { name: string; folder: string }
): Promise<SkillCopyName> {
  if (!isPlainName(to.folder) || to.name.trim() === '') throw new Error(t('skills.renameFailed'))
  const real = await resolvedPath(path)
  const links = real === null ? [] : await linksTo(roots, real)
  const destination = join(dirname(path), to.folder)
  const arrivals = [destination, ...links.map((link) => join(dirname(link), to.folder))]
  if (new Set(arrivals).size < arrivals.length)
    throw new Error(t('skills.renameLinksClash', { name: to.folder }))
  for (const next of arrivals) {
    if (await atPath(next, unlessCode('ENOENT', null, lstat(next))))
      throw new Error(t('skills.renameTaken', { name: to.folder }))
  }
  for (const folder of new Set([path, ...arrivals.map((next) => dirname(next))]))
    await atPath(folder, access(folder, constants.W_OK | constants.X_OK), notWritable)
  const text = withSkillName(meta.text, to.name)
  const file = join(destination, meta.marker)
  const mode = (await atPath(join(path, meta.marker), stat(join(path, meta.marker)))).mode & 0o777
  await atPath(destination, rename(path, destination))
  const putBack: Array<() => Promise<void>> = []
  try {
    for (const link of links) putBack.push(await moveLink(link, path, to.folder))
    await writeAtomically(file, text, mode)
  } catch (error) {
    for (const undo of putBack.reverse()) await undo()
    await atPath(path, rename(destination, path))
    throw isPermissionDenied(error)
      ? new Error(t('skills.renameNotWritable', { folder: path }), { cause: error })
      : error
  }
  return { path: destination, name: meta.name, folder: basename(path) }
}

export async function renameSkillCopy(
  roots: PackRoots,
  path: string,
  name: string
): Promise<SkillCopyName> {
  await renamableCopy(roots, path)
  const meta = await readMeta(path)
  const issues = checkSkillFormat({ ...meta, name, folder: name })
  if (issues.length > 0) throw new SkillFormatRefusal(name, issues)
  return moveCopy(roots, path, meta, { name, folder: name })
}

// Undo puts back the name and folder the copy had, even when they break the SKILL.md format.
export async function undoSkillRename(
  roots: PackRoots,
  path: string,
  previous: { name: string; folder: string }
): Promise<void> {
  await renamableCopy(roots, path)
  await moveCopy(roots, path, await readMeta(path), previous)
}
