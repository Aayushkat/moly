import { mkdir, open, readdir, readFile, realpath, stat } from 'node:fs/promises'
import { dirname, join, sep } from 'node:path'
import { isRecord } from '../../shared/record'
import type { AppState, SkillsSnapshot, SkillUsage } from '../../shared/types'
import { writeAtomically } from '../atomic-write'
import { atPath, unlessCode } from '../errno'
import { paths } from '../paths'
import {
  callsInLine,
  sessionFolder,
  summarizeUsage,
  windowStart,
  type SessionRuns,
  type SkillRun,
  type SkillCall
} from './usage-count'

// Bump whenever the index shape changes, so an older index is read again from scratch.
const VERSION = 4
const CHUNK = 1 << 20
const MAX_LINE = 16 << 20
const NEWLINE = 0x0a

interface FileMark {
  // Bytes read up to the end of the last whole line, so a half-written line is read again.
  size: number
  mtimeMs: number
  project?: string
  runs?: SkillRun[]
}

interface UsageIndex {
  version: typeof VERSION
  files: Record<string, FileMark>
  calls: SkillCall[]
}

export interface SkillUsageReader {
  cached(): Promise<SkillUsage | null>
  refresh(): Promise<SkillUsage>
}

export function claudeHistoryRoots(state: Pick<AppState, 'aiAccounts'>): string[] {
  return [
    join(paths.claudeBase(), 'projects'),
    ...state.aiAccounts
      .filter(({ vendor }) => vendor === 'claude')
      .map(({ configDir }) => join(configDir, 'projects'))
  ]
}

function isRun(value: unknown): value is SkillRun {
  return (
    isRecord(value) &&
    typeof value.name === 'string' &&
    typeof value.from === 'number' &&
    (value.until === undefined || typeof value.until === 'number')
  )
}

function isMark(value: unknown): value is FileMark {
  return (
    isRecord(value) &&
    typeof value.size === 'number' &&
    typeof value.mtimeMs === 'number' &&
    (value.project === undefined || typeof value.project === 'string') &&
    (value.runs === undefined || (Array.isArray(value.runs) && value.runs.every(isRun)))
  )
}

function isCall(value: unknown): value is SkillCall {
  return (
    isRecord(value) &&
    typeof value.id === 'string' &&
    typeof value.name === 'string' &&
    typeof value.at === 'string' &&
    (value.pack === undefined || typeof value.pack === 'string') &&
    (value.project === undefined || typeof value.project === 'string')
  )
}

function isIndex(value: unknown): value is UsageIndex {
  return (
    isRecord(value) &&
    value.version === VERSION &&
    isRecord(value.files) &&
    Object.values(value.files).every(isMark) &&
    Array.isArray(value.calls) &&
    value.calls.every(isCall)
  )
}

async function loadIndex(file: string): Promise<UsageIndex | null> {
  const text = await atPath(file, unlessCode('ENOENT', null, readFile(file, 'utf8')))
  if (text === null) return null
  try {
    const parsed: unknown = JSON.parse(text)
    if (isIndex(parsed)) return parsed
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error
  }
  return null
}

// Reads whole lines from `start` up to `end`; returns where the last whole line ends.
// A line over MAX_LINE is passed over without being kept. `line` is a view into a reused buffer: valid only until `onLine` returns.
async function readLines(
  path: string,
  start: number,
  end: number,
  onLine: (line: Buffer) => void
): Promise<number> {
  const handle = await open(path, 'r')
  try {
    const chunk = Buffer.alloc(CHUNK)
    let consumed = start
    let position = start
    let parts: Buffer[] = []
    let held = 0
    while (position < end) {
      const { bytesRead } = await handle.read(chunk, 0, Math.min(CHUNK, end - position), position)
      if (bytesRead === 0) break
      const data = chunk.subarray(0, bytesRead)
      let from = 0
      for (let at = data.indexOf(NEWLINE); at !== -1; at = data.indexOf(NEWLINE, from)) {
        const piece = data.subarray(from, at)
        if (held + piece.length <= MAX_LINE) {
          onLine(parts.length === 0 ? piece : Buffer.concat([...parts, piece], held + piece.length))
        }
        parts = []
        held = 0
        from = at + 1
        consumed = position + from
      }
      const tail = data.subarray(from)
      held += tail.length
      if (held > MAX_LINE) parts = []
      else if (tail.length > 0) parts.push(Buffer.from(tail))
      position += bytesRead
    }
    return consumed
  } finally {
    await handle.close()
  }
}

const SUBAGENTS = `${sep}subagents${sep}`

// A subagent transcript sits in `<session>/subagents/` next to `<session>.jsonl`.
function sessionTranscript(path: string): string | null {
  const at = path.lastIndexOf(SUBAGENTS)
  return at === -1 ? null : `${path.slice(0, at)}.jsonl`
}

// A folder's own transcripts come before its subfolders', so a session is read before its subagents.
async function transcripts(folder: string): Promise<string[]> {
  const entries = await atPath(
    folder,
    unlessCode('ENOENT', [], readdir(folder, { withFileTypes: true }))
  )
  const found = entries
    .filter((entry) => entry.isFile() && entry.name.endsWith('.jsonl'))
    .map((entry) => join(folder, entry.name))
  for (const entry of entries) {
    if (entry.isDirectory()) found.push(...(await transcripts(join(folder, entry.name))))
  }
  return found
}

// An account may link its history folder to another one; each real folder is read once.
async function distinctRoots(roots: string[]): Promise<string[]> {
  const seen = new Set<string>()
  const distinct: string[] = []
  for (const root of roots) {
    const real = await atPath(root, unlessCode('ENOENT', null, realpath(root)))
    if (real === null || seen.has(real)) continue
    seen.add(real)
    distinct.push(root)
  }
  return distinct
}

// Only these lines are decoded; they must cover every line shape `callsInLine` reads.
function isCandidate(line: Buffer): boolean {
  return (
    line.includes('"Skill"') ||
    line.includes('SKILL.md') ||
    (line.includes('"type":"user"') && !line.includes('"tool_result"'))
  )
}

export function installedSkillNames(snapshot: SkillsSnapshot): Set<string> {
  return new Set([
    ...snapshot.skills.map(({ name }) => name),
    ...snapshot.packs.flatMap(({ skills }) => skills.map(({ name }) => name)),
    ...snapshot.scopes.flatMap(({ targets }) =>
      targets.flatMap(({ foreign }) => foreign.map(({ name }) => name))
    )
  ])
}

function liveRuns(runs: SkillRun[], start: number): SkillRun[] {
  return runs.filter((run) => run.until === undefined || run.until >= start)
}

async function readHistory(
  roots: string[],
  previous: UsageIndex | null,
  now: Date,
  installed: ReadonlySet<string>
): Promise<UsageIndex> {
  const start = windowStart(now)
  const calls = new Map<string, SkillCall>()
  for (const call of previous?.calls ?? []) {
    if (Date.parse(call.at) >= start) calls.set(call.id, call)
  }
  const files: Record<string, FileMark> = {}
  for (const root of await distinctRoots(roots)) {
    for (const path of await transcripts(root)) {
      const info = await atPath(path, unlessCode('ENOENT', null, stat(path)))
      if (info === null) continue
      const mark = previous?.files[path]
      if (mark && mark.size === info.size && mark.mtimeMs === info.mtimeMs) {
        files[path] = mark
        continue
      }
      // No call in a file last written before the window can count.
      if (!mark && info.mtimeMs < start) continue
      const from = mark && info.size >= mark.size ? mark.size : 0
      const parent = sessionTranscript(path)
      const session: SessionRuns = {
        project: from > 0 ? mark?.project : undefined,
        runs: from > 0 ? (mark?.runs ?? []) : [],
        ...(parent === null ? {} : { parentRuns: files[parent]?.runs ?? [] })
      }
      const size = await atPath(
        path,
        unlessCode(
          'ENOENT',
          null,
          readLines(path, from, info.size, (line) => {
            if (session.project === undefined && line.includes('"cwd"'))
              session.project = sessionFolder(line.toString('utf8'))
            if (!isCandidate(line)) return
            for (const call of callsInLine(line.toString('utf8'), session, installed)) {
              if (!calls.has(call.id) && Date.parse(call.at) >= start) calls.set(call.id, call)
            }
          })
        )
      )
      if (size !== null)
        files[path] = {
          size,
          mtimeMs: info.mtimeMs,
          ...(session.project ? { project: session.project } : {}),
          ...(session.runs.length > 0 ? { runs: liveRuns(session.runs, start) } : {})
        }
    }
  }
  return { version: VERSION, files, calls: [...calls.values()] }
}

// `refresh` joins a running read, so reads never overlap and index writes keep their order.
export function skillUsageReader({
  file,
  sources,
  installed,
  now = () => new Date()
}: {
  file: () => string
  sources: () => string[]
  installed: () => Promise<ReadonlySet<string>>
  now?: () => Date
}): SkillUsageReader {
  let running: Promise<SkillUsage> | null = null
  const readAndStore = async (): Promise<SkillUsage> => {
    const path = file()
    const time = now()
    const index = await readHistory(sources(), await loadIndex(path), time, await installed())
    try {
      await atPath(path, mkdir(dirname(path), { recursive: true }))
      await atPath(path, writeAtomically(path, JSON.stringify(index)))
    } catch (error) {
      console.error('Saving the skill use index failed', error)
    }
    return summarizeUsage(index.calls, time)
  }
  return {
    refresh: () =>
      (running ??= readAndStore().finally(() => {
        running = null
      })),
    async cached() {
      const index = await loadIndex(file())
      return index && summarizeUsage(index.calls, now())
    }
  }
}
