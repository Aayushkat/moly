import { runFile } from '../process/spawn'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import { AGENT_KINDS, type AccountKind } from '../../shared/types'
import { renameHeld } from '../busy-file'
import { unlessCode } from '../errno'
import { paths } from '../paths'
import { cliName } from './sign-in'
import { terminateProcessGroup } from '../agents/process-group'
import { readProcessTable, type ProcessTable } from '../process/process-table'
import { stopWindowsTree, type StopTree } from '../process/windows-tree'

// What a sign-in starts, written before it starts: only one runs at a time, so one record is
// enough for the next launch to find what a crash left.
const schema = z.object({
  kind: z.enum(['github', ...AGENT_KINDS]),
  dir: z.string(),
  isNew: z.boolean(),
  pid: z.number().int().nullable()
})
export type PendingSignIn = z.infer<typeof schema>

export interface FoundProcess {
  command: string
  stop: () => Promise<void>
}

export interface RecoveryDeps {
  isOwned: (dir: string) => boolean
  findProcess: (pid: number) => Promise<FoundProcess | null>
  removeFolder: (dir: string, kind: AccountKind) => Promise<void>
}

const file = (): string => join(paths.userData(), 'pending-sign-in.json')

// Renamed into place, so a kill mid-write never leaves a half-written record.
export async function writePendingSignIn(entry: PendingSignIn): Promise<void> {
  await mkdir(paths.userData(), { recursive: true })
  const temp = `${file()}.tmp`
  await writeFile(temp, JSON.stringify(entry), { mode: 0o600 })
  await renameHeld(temp, file())
}

export async function clearPendingSignIn(): Promise<void> {
  await rm(file(), { force: true })
}

export async function readPendingSignIn(): Promise<PendingSignIn | null> {
  const text = await unlessCode('ENOENT', null, readFile(file(), 'utf8'))
  if (text === null) return null
  try {
    return schema.parse(JSON.parse(text))
  } catch (error) {
    console.error('Discarding an unreadable sign-in record', error)
    await clearPendingSignIn()
    return null
  }
}

export function isSignIn(command: string, kind: PendingSignIn['kind']): boolean {
  return command.toLowerCase().includes(cliName(kind)) && /\blogin\b/i.test(command)
}

export const psProcess = (pid: number): Promise<FoundProcess | null> =>
  runFile('ps', ['-o', 'command=', '-p', String(pid)]).then(
    ({ stdout }) => {
      const command = stdout.trim()
      return command ? { command, stop: () => terminateProcessGroup(pid) } : null
    },
    () => null
  )

/** Windows. The start time read with the command line pins the stop to that very process. */
export function tableProcess(
  read: () => Promise<ProcessTable> = readProcessTable,
  stopTree: StopTree = stopWindowsTree
): (pid: number) => Promise<FoundProcess | null> {
  return async (pid) => {
    const row = (await read()).rows.get(pid)
    if (!row || row.commandLine === null) return null
    return {
      command: row.commandLine,
      stop: () => stopTree({ pid, startedAt: row.startedAt, held: false })
    }
  }
}

// A reused pid must not be stopped, so the process is stopped only while it is still the CLI's
// login. A step that fails keeps the record, and the next launch tries again.
export async function recoverPendingSignIn(deps: RecoveryDeps): Promise<void> {
  const entry = await readPendingSignIn()
  if (!entry) return
  if (entry.pid !== null) {
    const found = await deps.findProcess(entry.pid)
    if (found && isSignIn(found.command, entry.kind)) await found.stop()
  }
  if (entry.isNew && !deps.isOwned(entry.dir)) await deps.removeFolder(entry.dir, entry.kind)
  await clearPendingSignIn()
}
