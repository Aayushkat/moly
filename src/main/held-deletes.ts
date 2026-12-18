import { mkdir, readdir, readFile, rm, rmdir } from 'node:fs/promises'
import { basename, dirname, join, win32 } from 'node:path'
import { t } from '../renderer/src/strings/t'
import { writeAtomically } from './atomic-write'
import { exists, fileFailed, hasCode, unlessCode } from './errno'

interface HeldItem {
  held: string
  from: string
  // Set while the item is moved back to `from` to be recycled there, so a run that stops part
  // way leaves an entry the next run recycles from `from`.
  returning?: true
}

const sameRoot = (a: string, b: string): boolean =>
  win32.parse(a).root.toLowerCase() === win32.parse(b).root.toLowerCase()

/**
 * Where a deleted item waits on Windows: on its own disk, so the move there is a rename. Moly's disk
 * holds it below Moly's folder; another disk or a network share at its root.
 */
export function holdingRoot(path: string, molyHome: string): string {
  return sameRoot(path, molyHome)
    ? win32.join(molyHome, 'held-deletes')
    : win32.join(win32.parse(path).root, '.molylab-held')
}

/** The system's recycle call, with a refusal named after the item. */
export function recycler(
  trashItem: (path: string) => Promise<void>
): (path: string) => Promise<void> {
  return (path) =>
    trashItem(path).catch((error: unknown) => {
      throw new Error(t('storage.recycleFailed', { path }), { cause: error })
    })
}

export interface HeldDeps {
  rootFor: (path: string) => string
  // The holding folder on Moly's own disk; swept whole when the list of held items is lost.
  homeRoot: string
  manifestFile: string
  recycle: (path: string) => Promise<void>
  rename: (from: string, to: string) => Promise<void>
  newSlot: () => string
}

export interface HeldDeletes {
  /** Moves the item into its holding folder and returns where it waits. */
  hold(path: string): Promise<string>
  /** Recycles every held item from where it lived; never rejects. */
  recycleAll(): Promise<void>
  /** Held items the last `recycleAll` could not recycle. */
  stuck(): readonly string[]
}

const isItem = (value: unknown): value is HeldItem =>
  typeof value === 'object' &&
  value !== null &&
  'held' in value &&
  'from' in value &&
  typeof value.held === 'string' &&
  typeof value.from === 'string' &&
  (!('returning' in value) || value.returning === true)

function parsed(text: string): HeldItem[] | null {
  try {
    const value: unknown = JSON.parse(text)
    if (typeof value !== 'object' || value === null || !('items' in value)) return null
    const { items } = value
    return Array.isArray(items) && items.every(isItem) ? items : null
  } catch {
    return null
  }
}

const logged = (error: unknown): void => console.error(error)

// Put back renames an item home without a call here; its entry stays until `recycleAll` finds the
// held path gone. The list is written before each move, so the next start recycles what a crashed
// run held.
export function heldDeletes(d: HeldDeps): HeldDeletes {
  let items: HeldItem[] | null = null
  let leftovers = false
  let writes: Promise<void> = Promise.resolve()
  let stuck: readonly string[] = []

  async function load(): Promise<HeldItem[]> {
    if (items) return items
    const text = await unlessCode('ENOENT', null, readFile(d.manifestFile, 'utf8'))
    const found = text === null ? [] : parsed(text)
    if (found === null) {
      const aside = `${d.manifestFile}.bad`
      await d.rename(d.manifestFile, aside).then(
        () => console.error('The held deletes list was unreadable and is set aside as', aside),
        (error: unknown) => console.error('The unreadable held deletes list stays in place', error)
      )
      leftovers = true
    }
    items ??= found ?? []
    return items
  }

  // Each write saves the list as it is when the write runs; one runs at a time.
  function save(): Promise<void> {
    const write = writes.then(() =>
      writeAtomically(d.manifestFile, JSON.stringify({ items: items ?? [] }, null, 2))
    )
    writes = write.catch(() => undefined)
    return write
  }

  async function change(edit: (current: HeldItem[]) => HeldItem[]): Promise<void> {
    items = edit(await load())
    await save()
  }

  const mark = (held: string, returning: boolean): Promise<void> =>
    change((current) =>
      current.map((item) =>
        item.held !== held
          ? item
          : returning
            ? { ...item, returning: true }
            : { held: item.held, from: item.from }
      )
    )

  // An empty slot folder goes; one that still holds something stays.
  const dropSlot = (slot: string): Promise<void> =>
    unlessCode(['ENOENT', 'ENOTEMPTY', 'EEXIST'], undefined, rmdir(slot)).catch(logged)

  async function forget(held: string): Promise<void> {
    await change((current) => current.filter((item) => item.held !== held)).catch(logged)
    await rm(dirname(held), { recursive: true, force: true }).catch(logged)
  }

  async function recycled(path: string): Promise<boolean> {
    try {
      await d.recycle(path)
      return true
    } catch (error) {
      logged(error)
      return false
    }
  }

  // Where the item still is when it could not be recycled, else null.
  async function recycleItem(item: HeldItem): Promise<string | null> {
    const { held, from } = item
    if (!(await exists(held))) {
      if (!item.returning || !(await exists(from))) return null
      return (await recycled(from)) ? null : from
    }
    if ((await exists(from)) || !(await exists(dirname(from))))
      return (await recycled(held)) ? null : held
    await mark(held, true)
    await d.rename(held, from)
    if (await recycled(from)) return null
    try {
      await d.rename(from, held)
    } catch (error) {
      logged(fileFailed(from, error))
      return from
    }
    await mark(held, false)
    return held
  }

  async function recycleLeftovers(): Promise<void> {
    const slots = await unlessCode('ENOENT', [], readdir(d.homeRoot))
    for (const slot of slots) {
      const folder = join(d.homeRoot, slot)
      for (const name of await unlessCode('ENOTDIR', [], readdir(folder))) {
        await recycled(join(folder, name))
      }
      await dropSlot(folder)
    }
  }

  return {
    async hold(path) {
      const root = d.rootFor(path)
      const held = join(root, d.newSlot(), basename(path))
      try {
        await change((current) => [...current, { held, from: path }])
      } catch (error) {
        await forget(held)
        throw fileFailed(d.manifestFile, error)
      }
      try {
        await mkdir(dirname(held), { recursive: true })
      } catch (error) {
        await forget(held)
        throw new Error(t('skills.heldNoFolder', { folder: root, path }), { cause: error })
      }
      try {
        await d.rename(path, held)
      } catch (error) {
        await forget(held)
        throw hasCode(error, 'EXDEV')
          ? new Error(t('skills.heldOtherDisk', { path }), { cause: error })
          : fileFailed(path, error)
      }
      return held
    },
    async recycleAll() {
      try {
        const current = [...(await load())]
        if (leftovers) {
          await recycleLeftovers()
          leftovers = false
        }
        const gone = new Set<string>()
        const left: string[] = []
        for (const item of current) {
          const at = await recycleItem(item).catch((error: unknown) => {
            logged(error)
            return item.held
          })
          if (at !== null) {
            left.push(at)
            continue
          }
          gone.add(item.held)
          await dropSlot(dirname(item.held))
        }
        stuck = left
        if (gone.size > 0) await change((now) => now.filter((item) => !gone.has(item.held)))
      } catch (error) {
        logged(error)
      }
    },
    stuck: () => stuck
  }
}
