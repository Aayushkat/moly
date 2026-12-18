import { constants } from 'node:fs'
import { lstat, open, type FileHandle } from 'node:fs/promises'
import { platform } from './platform'

export type OpenMode = 'read' | 'write' | 'create'

const POSIX_FLAGS: Record<OpenMode, number> = {
  read: constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  write: constants.O_WRONLY | constants.O_NOFOLLOW,
  create: constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW
}

function linkRefused(path: string): Error {
  return Object.assign(new Error(`Refused a link at ${path}`), { code: 'ELOOP' })
}

/** Windows has no O_NOFOLLOW, so there the open is checked instead: lstat, open, then the handle must be the
 *  file lstat saw, compared as bigints because a Windows file index is 64 bits. This is a substitute, not an
 *  equivalent: a link swapped in between that points at the very file lstat saw still opens, which is the
 *  file the caller meant. */
export async function openNoFollow(
  path: string,
  mode: OpenMode,
  o: { fileMode?: number } = {}
): Promise<FileHandle> {
  if (platform === 'mac') return open(path, POSIX_FLAGS[mode], o.fileMode)
  if (mode === 'create') {
    return open(path, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL, o.fileMode)
  }
  const before = await lstat(path, { bigint: true })
  if (before.isSymbolicLink()) throw linkRefused(path)
  const handle = await open(path, mode === 'read' ? 'r' : 'r+')
  try {
    const opened = await handle.stat({ bigint: true })
    if (opened.dev !== before.dev || opened.ino !== before.ino) throw linkRefused(path)
    return handle
  } catch (error) {
    await handle.close()
    throw error
  }
}
