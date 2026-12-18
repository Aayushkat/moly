import { existsSync } from 'node:fs'
import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rename,
  rm,
  writeFile
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { heldDeletes, holdingRoot, type HeldDeps } from '../../src/main/held-deletes'
import { putBackFromTrash } from '../../src/main/trash'
import { t } from '../../src/renderer/src/strings/t'

it('holds an item on Moly’s disk below Moly’s folder, whatever the drive letter’s case', () => {
  const home = 'C:\\Users\\a\\molylab'
  expect(holdingRoot('C:\\Users\\a\\.claude\\skills\\x', home)).toBe(
    'C:\\Users\\a\\molylab\\held-deletes'
  )
  expect(holdingRoot('c:\\Users\\a\\x', home)).toBe('C:\\Users\\a\\molylab\\held-deletes')
})

it('holds an item on another disk or a network share at its root', () => {
  const home = 'C:\\Users\\a\\molylab'
  expect(holdingRoot('D:\\work\\repo\\.claude\\skills\\x', home)).toBe('D:\\.molylab-held')
  expect(holdingRoot('\\\\nas\\team\\repo\\x', home)).toBe('\\\\nas\\team\\.molylab-held')
})

let root = ''
let skills = ''
let pack = ''
let molyHome = ''
let manifest = ''
let recycled: string[] = []
let slots = 0

const removeItem = async (path: string): Promise<void> => {
  recycled.push(path)
  await rm(path, { recursive: true })
}

beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'moly-held-')))
  skills = join(root, 'skills')
  pack = join(skills, 'pack')
  molyHome = join(root, 'molylab')
  manifest = join(root, 'held-deletes.json')
  recycled = []
  slots = 0
  await mkdir(join(pack, 'docs'), { recursive: true })
  await writeFile(join(pack, 'SKILL.md'), 'skill')
})
afterEach(async () => {
  vi.restoreAllMocks()
  await rm(root, { recursive: true, force: true })
})

const holding = (): string => join(molyHome, 'held-deletes')

function deps(over: Partial<HeldDeps> = {}): HeldDeps {
  return {
    rootFor: holding,
    homeRoot: holding(),
    manifestFile: manifest,
    recycle: removeItem,
    rename,
    newSlot: () => `slot-${++slots}`,
    ...over
  }
}

const listed = async (): Promise<unknown> => JSON.parse(await readFile(manifest, 'utf8'))

it('puts a held pack back with the usual put-back, and then has nothing to recycle', async () => {
  const held = heldDeletes(deps())
  const to = await held.hold(pack)
  expect(existsSync(pack)).toBe(false)
  expect(existsSync(join(to, 'SKILL.md'))).toBe(true)
  expect(await listed()).toEqual({ items: [{ held: to, from: pack }] })

  await putBackFromTrash([{ from: pack, to }])
  expect(existsSync(join(pack, 'SKILL.md'))).toBe(true)
  await held.recycleAll()
  expect(recycled).toEqual([])
  expect(await listed()).toEqual({ items: [] })
  expect(await readdir(holding())).toEqual([])
})

it('recycles a held pack from where it lived, so the Recycle Bin knows its place', async () => {
  const held = heldDeletes(deps())
  const to = await held.hold(pack)
  await held.recycleAll()
  expect(recycled).toEqual([pack])
  expect(existsSync(pack)).toBe(false)
  expect(existsSync(to)).toBe(false)
  expect(await readdir(holding())).toEqual([])
  expect(await listed()).toEqual({ items: [] })
  expect(held.stuck()).toEqual([])
})

it('recycles at the next start what a run that crashed still held', async () => {
  await heldDeletes(deps()).hold(pack)
  await heldDeletes(deps()).recycleAll()
  expect(recycled).toEqual([pack])
  expect(await listed()).toEqual({ items: [] })
})

it('recycles from the holding folder when something new took the pack’s place', async () => {
  const held = heldDeletes(deps())
  const to = await held.hold(pack)
  await mkdir(pack)
  await writeFile(join(pack, 'new.md'), 'new')
  await held.recycleAll()
  expect(recycled).toEqual([to])
  expect(await readdir(pack)).toEqual(['new.md'])
})

it('keeps a pack Windows would not recycle, lists it, and recycles it on a later try', async () => {
  const refuse = vi.fn(() => Promise.reject(new Error('refused')))
  const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
  const held = heldDeletes(deps({ recycle: refuse }))
  const to = await held.hold(pack)
  await held.recycleAll()
  expect(refuse).toHaveBeenCalledWith(pack)
  expect(existsSync(pack)).toBe(false)
  expect(existsSync(join(to, 'SKILL.md'))).toBe(true)
  expect(held.stuck()).toEqual([to])
  expect(await listed()).toEqual({ items: [{ held: to, from: pack }] })
  expect(error).toHaveBeenCalled()

  const later = heldDeletes(deps())
  await later.recycleAll()
  expect(recycled).toEqual([pack])
  expect(later.stuck()).toEqual([])
  expect(await listed()).toEqual({ items: [] })
})

it('recycles at the next start a pack a cut-short quit had moved back but not recycled', async () => {
  const held = heldDeletes(deps({ recycle: () => new Promise<void>(() => undefined) }))
  await held.hold(pack)
  void held.recycleAll()
  await vi.waitFor(() => expect(existsSync(pack)).toBe(true))
  await heldDeletes(deps()).recycleAll()
  expect(recycled).toEqual([pack])
  expect(existsSync(pack)).toBe(false)
  expect(await listed()).toEqual({ items: [] })
})

it('lists a pack that could neither be recycled nor held again where it now is', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
  let refuseBack = false
  const held = heldDeletes(
    deps({
      recycle: () => Promise.reject(new Error('refused')),
      rename: (from, to) =>
        refuseBack && from === pack ? Promise.reject(new Error('locked')) : rename(from, to)
    })
  )
  const to = await held.hold(pack)
  refuseBack = true
  await held.recycleAll()
  expect(existsSync(join(pack, 'SKILL.md'))).toBe(true)
  expect(held.stuck()).toEqual([pack])
  expect(await listed()).toEqual({ items: [{ held: to, from: pack, returning: true }] })

  await heldDeletes(deps()).recycleAll()
  expect(recycled).toEqual([pack])
  expect(await listed()).toEqual({ items: [] })
})

it('refuses an item it cannot move to the holding folder on its disk, and leaves no trace', async () => {
  const otherDisk = Object.assign(new Error('cross-device'), { code: 'EXDEV' })
  const held = heldDeletes(deps({ rename: () => Promise.reject(otherDisk) }))
  await expect(held.hold(pack)).rejects.toThrow(t('skills.heldOtherDisk', { path: pack }))
  expect(existsSync(join(pack, 'SKILL.md'))).toBe(true)
  expect(await listed()).toEqual({ items: [] })
  expect(await readdir(holding())).toEqual([])
})

it('sets an unreadable list aside and still recycles what the holding folder has', async () => {
  const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
  const to = await heldDeletes(deps()).hold(pack)
  await writeFile(manifest, '{ not json')
  await heldDeletes(deps()).recycleAll()
  expect(recycled).toEqual([to])
  expect(existsSync(`${manifest}.bad`)).toBe(true)
  expect(await readdir(holding())).toEqual([])
  expect(error).toHaveBeenCalledWith(expect.any(String), `${manifest}.bad`)
})
