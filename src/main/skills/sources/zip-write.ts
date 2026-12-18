import { lstat, open } from 'node:fs/promises'
import { join, relative, sep } from 'node:path'
import { promisify } from 'node:util'
import { crc32, deflateRaw } from 'node:zlib'
import { walk } from '../../config/fs-safe'
import { openNoFollow } from '../../open-no-follow'

// The plain zip format that extractSkillZip reads: no zip64, so every size and offset stays below 0xFFFFFFFF
// and the entry count below 0xFFFF (both values are zip64 markers).
const MAX_32 = 0xffffffff
const MAX_ENTRIES = 0xffff
// The most Node reads from a file in one call; a file is read whole, so this bounds a file in the archive.
const MAX_FILE = 2 ** 31 - 1
const deflate = promisify(deflateRaw)
const VERSION_NEEDED = 20
const MADE_BY_UNIX = (3 << 8) | VERSION_NEEDED
const UTF8_NAME = 0x0800
const STORED = 0
const DEFLATED = 8
const FOLDER_MODE = 0o040755
// Windows records no execute bit, so a zip written there marks every file as not executable.
const fileMode = (mode: number): number => (mode & 0o100 ? 0o100755 : 0o100644)

export class ZipTooLarge extends Error {}

interface Entry {
  name: string
  path: string
  folder: boolean
}

/**
 * Writes the folders `names` in `root`, with everything below them, into a new zip at `archive`: folders as
 * `name/`, files deflated, UTF-8 names with `/`, sorted so the archive does not depend on the listing order.
 */
export async function writeSkillZip(
  archive: string,
  root: string,
  names: readonly string[],
  signal?: AbortSignal
): Promise<void> {
  const entries = await listEntries(root, names)
  if (entries.length >= MAX_ENTRIES) throw new ZipTooLarge()
  const handle = await open(archive, 'wx')
  try {
    const directory: Buffer[] = []
    let offset = 0
    for (const entry of entries) {
      signal?.throwIfAborted()
      const packed = await packEntry(entry)
      const local = header(packed, offset)
      if (offset + local.length + packed.data.length >= MAX_32) throw new ZipTooLarge()
      await handle.write(local)
      await handle.write(packed.data)
      directory.push(header(packed, offset, true))
      offset += local.length + packed.data.length
    }
    const central = Buffer.concat(directory)
    if (offset + central.length >= MAX_32) throw new ZipTooLarge()
    await handle.write(central)
    await handle.write(endRecord(entries.length, central.length, offset))
  } finally {
    await handle.close()
  }
}

async function listEntries(root: string, names: readonly string[]): Promise<Entry[]> {
  const entries: Entry[] = []
  const add = (path: string, folder: boolean): void => {
    const name = relative(root, path).split(sep).join('/')
    entries.push({ name: folder ? `${name}/` : name, path, folder })
  }
  for (const name of names) {
    const top = join(root, name)
    add(top, true)
    for (const found of await walk(top, { maxDepth: Infinity }))
      add(found.path, found.type === 'dir')
  }
  return entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
}

interface Packed {
  name: Buffer
  method: number
  crc: number
  size: number
  data: Buffer
  mode: number
  mtime: Date
}

async function packEntry(entry: Entry): Promise<Packed> {
  const name = Buffer.from(entry.name, 'utf8')
  if (entry.folder) {
    const { mtime } = await lstat(entry.path)
    return {
      name,
      method: STORED,
      crc: 0,
      size: 0,
      data: Buffer.alloc(0),
      mode: FOLDER_MODE,
      mtime
    }
  }
  const handle = await openNoFollow(entry.path, 'read')
  try {
    const info = await handle.stat()
    if (info.size >= MAX_FILE) throw new ZipTooLarge()
    const content = await handle.readFile()
    const data = content.length ? await deflate(content) : content
    return {
      name,
      method: content.length ? DEFLATED : STORED,
      crc: crc32(content),
      size: content.length,
      data,
      mode: fileMode(info.mode),
      mtime: info.mtime
    }
  } finally {
    await handle.close()
  }
}

function header(entry: Packed, offset: number, central = false): Buffer {
  const fixed = central ? 46 : 30
  const out = Buffer.alloc(fixed + entry.name.length)
  // Central headers carry "version made by" first, which shifts the fields both headers share by 2 bytes.
  const at = central ? 2 : 0
  out.writeUInt32LE(central ? 0x02014b50 : 0x04034b50, 0)
  if (central) out.writeUInt16LE(MADE_BY_UNIX, 4)
  out.writeUInt16LE(VERSION_NEEDED, 4 + at)
  out.writeUInt16LE(UTF8_NAME, 6 + at)
  out.writeUInt16LE(entry.method, 8 + at)
  out.writeUInt32LE(dosDateTime(entry.mtime), 10 + at)
  out.writeUInt32LE(entry.crc, 14 + at)
  out.writeUInt32LE(entry.data.length, 18 + at)
  out.writeUInt32LE(entry.size, 22 + at)
  out.writeUInt16LE(entry.name.length, 26 + at)
  if (central) {
    out.writeUInt32LE((entry.mode << 16) >>> 0, 38)
    out.writeUInt32LE(offset, 42)
  }
  entry.name.copy(out, fixed)
  return out
}

function endRecord(count: number, size: number, offset: number): Buffer {
  const out = Buffer.alloc(22)
  out.writeUInt32LE(0x06054b50, 0)
  out.writeUInt16LE(count, 8)
  out.writeUInt16LE(count, 10)
  out.writeUInt32LE(size, 12)
  out.writeUInt32LE(offset, 16)
  return out
}

// MS-DOS time in local time, two-second steps, years 1980 to 2107: time in the low 16 bits, date in the high.
function dosDateTime(date: Date): number {
  const year = date.getFullYear()
  if (year < 1980) return dosDateTime(new Date(1980, 0, 1))
  if (year > 2107) return dosDateTime(new Date(2107, 11, 31, 23, 59, 58))
  const time = (date.getHours() << 11) | (date.getMinutes() << 5) | (date.getSeconds() >> 1)
  const day = ((year - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate()
  return ((day << 16) | time) >>> 0
}
