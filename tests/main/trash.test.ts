import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { moveToTrash, putBackFromTrash } from '../../src/main/trash'
import { t } from '../../src/renderer/src/strings/t'
import { tempRoot } from '../fixtures/skills'

vi.mock('node:fs/promises', async (original) => ({
  ...(await original<typeof import('node:fs/promises')>()),
  rename: () => Promise.reject(Object.assign(new Error('cross-device link'), { code: 'EXDEV' }))
}))

it('says an item on another disk cannot go to the Trash', async () => {
  const root = tempRoot('trash')
  mkdirSync(join(root, 'Trash'))
  const path = join(root, 'volume/review')
  await expect(moveToTrash(path, join(root, 'Trash'))).rejects.toThrow(
    t('skills.trashOtherDisk', { path })
  )
})

it('names the Trash folder when it is missing and the destination when a move back fails', async () => {
  const root = tempRoot('trash-back')
  const gone = join(root, 'Trash')
  await expect(
    putBackFromTrash([{ from: join(root, 'skills/review'), to: join(gone, 'review') }])
  ).rejects.toThrow(t('skills.putBackNoTrash', { path: gone }))

  mkdirSync(gone)
  mkdirSync(join(gone, 'review'))
  const from = join(root, 'skills/review')
  await expect(putBackFromTrash([{ from, to: join(gone, 'review') }])).rejects.toThrow(
    t('errors.fileFailed', { path: from, code: 'EXDEV' })
  )
})
