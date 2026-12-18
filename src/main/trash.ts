import { mkdir, rename } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { t } from '../renderer/src/strings/t'
import { atPath, exists, fileFailed, hasCode } from './errno'

// Moly moves an item into the user's Trash folder itself, so it knows where the item landed and
// can put it back; the system call that trashes a file does not say where it went. Finder lists
// the item in the Trash as usual. The Trash folder cannot be listed without full disk access, but
// one named entry in it can be looked up. An item on another disk cannot be renamed into it.
export async function moveToTrash(path: string, trash: string): Promise<string> {
  const name = basename(path)
  for (let copy = 1; ; copy++) {
    const to = join(trash, copy === 1 ? name : `${name} ${copy}`)
    if (await exists(to)) continue
    await atPath(path, rename(path, to), (at, error) =>
      hasCode(error, 'EXDEV')
        ? new Error(t('skills.trashOtherDisk', { path: at }), { cause: error })
        : fileFailed(at, error)
    )
    return to
  }
}

function keepExisting(error: unknown): void {
  if (!hasCode(error, 'EEXIST')) throw error
}

export interface TrashMove {
  from: string
  to: string
}

// Every item is checked before any moves; the latest move goes back first. Each item that is back
// leaves `moves`, so a put-back that stops part way can be tried again for the rest. The folder an
// item lived in is recreated when it is gone; a folder above that is not.
export async function putBackFromTrash(moves: TrashMove[]): Promise<void> {
  for (const { from, to } of moves) {
    if (await exists(from)) throw new Error(t('skills.putBackTaken', { path: from }))
    if (!(await exists(dirname(to))))
      throw new Error(t('skills.putBackNoTrash', { path: dirname(to) }))
    if (!(await exists(to))) throw new Error(t('skills.putBackEmptied', { path: to }))
  }
  while (moves.length > 0) {
    const { from, to } = moves[moves.length - 1]
    await atPath(dirname(from), mkdir(dirname(from)).catch(keepExisting))
    await atPath(from, rename(to, from))
    moves.pop()
  }
}
