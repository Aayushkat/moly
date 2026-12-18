import { lstat, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { t } from '../../renderer/src/strings/t'
import { messageOf } from '../../shared/errors'
import type { Platform } from '../../shared/platform'
import { withDeadline } from '../deadline'
import { unlessCode } from '../errno'
import { openNoFollow } from '../open-no-follow'
import {
  environmentFacts,
  missingProgram,
  tailText,
  type DiagnosticFacts,
  type LogFact,
  type ProgramFact,
  type ShimFileFact
} from './facts'

export interface CollectDeps {
  platform: Platform
  build: DiagnosticFacts['build']
  system: () => Omit<DiagnosticFacts['system'], 'platform'>
  resolveEnv: () => Promise<NodeJS.ProcessEnv>
  findProgram: (name: ProgramFact['name'], env: NodeJS.ProcessEnv) => Promise<ProgramFact>
  findGitBash: (env: NodeJS.ProcessEnv) => Promise<DiagnosticFacts['gitBash']>
  shimsDir: string
  /** The launcher files Moly writes; only these have their text read. */
  shimNames: readonly string[]
  userData: string
  now: () => Date
}

const LOG_NAMES = ['exit.log', 'start.log', 'restart-problems.jsonl'] as const
const PROGRAM_NAMES: ProgramFact['name'][] = ['claude', 'codex', 'grok', 'gh', 'git']
const DEADLINE_MS = 20_000
const LOG_TAIL_BYTES = 2 * 1024 * 1024
const SHIM_TEXT_BYTES = 64 * 1024

/**
 * Every part is collected on its own: a part that fails or outlives the one deadline becomes its error text,
 * because a broken lookup is what the export is meant to show.
 */
export async function collectFacts(deps: CollectDeps): Promise<DiagnosticFacts> {
  const ends = Date.now() + DEADLINE_MS
  const bounded = <T>(work: () => Promise<T>): Promise<T> =>
    withDeadline(work(), Math.max(0, ends - Date.now()), t('diagnostics.timedOut'))

  const envRead = await bounded(deps.resolveEnv).then(
    (env) => ({ env, error: null }),
    (error: unknown) => ({ env: {}, error: messageOf(error) })
  )
  const programs = PROGRAM_NAMES.map((name) =>
    bounded(() => deps.findProgram(name, envRead.env)).catch((error: unknown) =>
      missingProgram(name, messageOf(error))
    )
  )
  const gitBash = bounded(() => deps.findGitBash(envRead.env)).catch((error: unknown) => ({
    bash: null,
    error: messageOf(error)
  }))
  const shims = bounded(() => readShims(deps)).catch((error: unknown) => ({
    folder: deps.shimsDir,
    files: [],
    error: messageOf(error)
  }))
  const logs = LOG_NAMES.map((name) =>
    bounded(() => readLog(join(deps.userData, name), name)).catch((error: unknown): LogFact => ({
      name,
      text: null,
      cutFrom: null,
      error: messageOf(error)
    }))
  )
  return {
    createdAt: deps.now().toISOString(),
    build: deps.build,
    system: { platform: deps.platform, ...deps.system() },
    environment: { ...environmentFacts(envRead.env, deps.platform), error: envRead.error },
    programs: await Promise.all(programs),
    gitBash: await gitBash,
    shims: await shims,
    logs: await Promise.all(logs)
  }
}

/** Up to `maxBytes` of a regular file, from its start or its end, never through a link. */
async function readNoFollow(
  path: string,
  maxBytes: number,
  from: 'start' | 'end'
): Promise<{ bytes: Buffer; offset: number }> {
  const handle = await openNoFollow(path, 'read')
  try {
    const info = await handle.stat()
    if (!info.isFile()) throw new Error(t('config.notFile', { path }))
    const offset = from === 'end' ? Math.max(0, info.size - maxBytes) : 0
    const buffer = Buffer.alloc(Math.min(maxBytes, info.size))
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, offset)
    return { bytes: buffer.subarray(0, bytesRead), offset }
  } finally {
    await handle.close()
  }
}

async function readLog(path: string, name: string): Promise<LogFact> {
  // One byte more than kept, so tailText sees whether the kept part starts a line.
  const read = await unlessCode('ENOENT', null, readNoFollow(path, LOG_TAIL_BYTES + 1, 'end'))
  if (read === null) return { name, text: null, cutFrom: null, error: null }
  return { name, ...tailText(read.bytes, read.offset), error: null }
}

async function readShims(deps: CollectDeps): Promise<DiagnosticFacts['shims']> {
  const names = await unlessCode('ENOENT', [], readdir(deps.shimsDir))
  const files = await Promise.all(names.sort().map((name) => readShim(deps, name)))
  return { folder: deps.shimsDir, files, error: null }
}

async function readShim(deps: CollectDeps, name: string): Promise<ShimFileFact> {
  const path = join(deps.shimsDir, name)
  let listed: ShimFileFact
  try {
    const info = await lstat(path)
    listed = { name, bytes: info.size, modified: info.mtime.toISOString(), text: null, error: null }
  } catch (error) {
    return { name, bytes: null, modified: null, text: null, error: messageOf(error) }
  }
  if (!deps.shimNames.includes(name)) return listed
  try {
    const { bytes } = await readNoFollow(path, SHIM_TEXT_BYTES, 'start')
    return { ...listed, text: bytes.toString('utf8') }
  } catch (error) {
    return { ...listed, error: messageOf(error) }
  }
}
