import { mkdir, realpath, readFile, writeFile, readdir, type FileHandle } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { t } from '../../renderer/src/strings/t'
import { writeAtomically } from '../atomic-write'
import { atPath, deleteFailed, unlinkGone, hasCode, unlessCode } from '../errno'
import { openNoFollow } from '../open-no-follow'
import { isSamePath } from '../path-check'

export async function saveHandover(dir: string, id: string, text: string): Promise<string> {
  await mkdir(dir, { recursive: true, mode: 0o700 })
  for (let n = 1; ; n++) {
    const file = join(dir, `${id}-${n}.md`)
    try {
      await writeFile(file, text, { flag: 'wx', mode: 0o600 })
      return file
    } catch (error) {
      if (!hasCode(error, 'EEXIST')) throw error
    }
  }
}

async function handoverHandle(
  dir: string,
  file: string,
  mode: 'read' | 'write'
): Promise<FileHandle> {
  const invalid = (): Error => new Error(t('compact.invalidFile'))
  try {
    if (!file.endsWith('.md')) throw invalid()
    const [base, parent] = await Promise.all([realpath(dir), realpath(dirname(file))])
    if (!isSamePath(parent, base)) throw invalid()
    const handle = await openNoFollow(file, mode)
    try {
      if (!(await handle.stat()).isFile()) throw invalid()
      return handle
    } catch (error) {
      await handle.close()
      throw error
    }
  } catch (error) {
    if (hasCode(error, 'ELOOP')) throw invalid()
    if (hasCode(error, 'ENOENT')) throw new Error(t('compact.missingFile'), { cause: error })
    throw error
  }
}

export async function readHandover(dir: string, file: string): Promise<string> {
  const handle = await handoverHandle(dir, file, 'read')
  try {
    return await handle.readFile('utf8')
  } finally {
    await handle.close()
  }
}

export async function writeHandover(dir: string, file: string, text: string): Promise<void> {
  await (await handoverHandle(dir, file, 'write')).close()
  await writeAtomically(file, text)
}

export async function saveDigest(dir: string, id: string, text: string): Promise<void> {
  await mkdir(dir, { recursive: true, mode: 0o700 })
  await writeFile(join(dir, `${id}.digest`), text, { mode: 0o600 })
}

export function readDigest(dir: string, id: string): Promise<string | null> {
  return unlessCode('ENOENT', null, readFile(join(dir, `${id}.digest`), 'utf8'))
}

export async function removeHandovers(
  dir: string,
  ids: ReadonlySet<string>,
  o: { keep?: ReadonlySet<string>; named?: string[]; deleted?: () => void } = {}
): Promise<void> {
  const files = await atPath(dir, unlessCode('ENOENT', [], readdir(dir)), deleteFailed)
  const keep = new Set([...(o.keep ?? [])].map((file) => resolve(file)))
  const named = new Set(
    (o.named ?? [])
      .filter((file) => dirname(resolve(file)) === resolve(dir))
      .map((file) => resolve(file))
  )
  for (const name of files) {
    const path = join(dir, name)
    const id = /^(.+)(?:-[1-9]\d*\.md|\.digest)$/.exec(name)?.[1]
    if (keep.has(resolve(path)) || (!(id && ids.has(id)) && !named.has(resolve(path)))) continue
    await unlinkGone(path, o.deleted)
  }
}
