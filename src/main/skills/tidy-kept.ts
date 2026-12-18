import { mkdir, readFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { z } from 'zod'
import type { KeptPack, TidyKept } from '../../shared/types'
import { writeAtomically } from '../atomic-write'
import { atPath, unlessCode } from '../errno'

const VERSION = 1
const keyed = z.record(z.string(), z.unknown())
const keptFile = z.object({ version: z.literal(VERSION), kept: keyed })
const keptPack = z.object({ keptAt: z.number().finite(), skills: z.array(z.string()) })

export interface TidyKeptStore {
  read(): Promise<TidyKept>
  keep(placeKey: string, packId: string, skills: string[]): Promise<TidyKept>
  forget(placeKey: string, packId: string): Promise<TidyKept>
}

// A record that cannot be read is dropped: the pack only shows up on the Tidy board again.
function readablePacks(value: unknown): Record<string, KeptPack> {
  const packs = keyed.safeParse(value)
  if (!packs.success) return {}
  return Object.fromEntries(
    Object.entries(packs.data).flatMap(([packId, entry]) => {
      const parsed = keptPack.safeParse(entry)
      return parsed.success ? [[packId, parsed.data]] : []
    })
  )
}

function readableKept(value: unknown): TidyKept {
  const file = keptFile.safeParse(value)
  if (!file.success) return {}
  return Object.fromEntries(
    Object.entries(file.data.kept)
      .map(([placeKey, packs]) => [placeKey, readablePacks(packs)] as const)
      .filter(([, packs]) => Object.keys(packs).length > 0)
  )
}

function withoutPack(kept: TidyKept, placeKey: string, packId: string): TidyKept {
  const packs = { ...kept[placeKey] }
  delete packs[packId]
  const rest = { ...kept }
  delete rest[placeKey]
  return Object.keys(packs).length > 0 ? { ...rest, [placeKey]: packs } : rest
}

// Writes run one after another and each reads the file afresh, so two quick decisions both land.
export function tidyKeptStore({
  file,
  now
}: {
  file: () => string
  now: () => number
}): TidyKeptStore {
  let writes: Promise<unknown> = Promise.resolve()
  const read = async (): Promise<TidyKept> => {
    const path = file()
    const text = await atPath(path, unlessCode('ENOENT', null, readFile(path, 'utf8')))
    if (text === null) return {}
    try {
      return readableKept(JSON.parse(text))
    } catch (error) {
      if (error instanceof SyntaxError) return {}
      throw error
    }
  }
  const edit = (change: (kept: TidyKept) => TidyKept): Promise<TidyKept> => {
    const write = writes.then(async () => {
      const kept = change(await read())
      const path = file()
      await atPath(path, mkdir(dirname(path), { recursive: true }))
      await atPath(path, writeAtomically(path, JSON.stringify({ version: VERSION, kept })))
      return kept
    })
    writes = write.catch(() => undefined)
    return write
  }
  return {
    read,
    keep: (placeKey, packId, skills) =>
      edit((kept) => ({
        ...kept,
        [placeKey]: { ...kept[placeKey], [packId]: { keptAt: now(), skills } }
      })),
    forget: (placeKey, packId) => edit((kept) => withoutPack(kept, placeKey, packId))
  }
}
