import { setTimeout as sleep } from 'node:timers/promises'
import { win32 } from 'node:path'
import { t } from '../../renderer/src/strings/t'
import { ProcessGroupTerminationError } from '../agents/process-group'
import { hasCode } from '../errno'
import { readProcessTable, type ProcessRow, type ProcessTable } from './process-table'
import { runFile } from './spawn'

// Best effort: without Job Objects a process whose parent exited before the snapshot is no longer linked
// to its tree, so neither the plan nor taskkill /T finds it and it survives.

export interface TreeRoot {
  pid: number
  /** null: read it from the table, which only a held root may do. */
  startedAt: number | null
  /** Moly holds the live child, so Windows cannot have reused its pid. */
  held: boolean
}

export interface TreePlan {
  /** Deepest first. */
  members: ProcessRow[]
  taskkillRoots: number[]
}

const EMPTY_PLAN: TreePlan = { members: [], taskkillRoots: [] }
// 0 is the idle process and 4 is System; neither can be Moly's.
const LAST_SYSTEM_PID = 4

/** Which processes form the tree of `root`, proven by parent links and start times. */
export function planTreeStop(table: ProcessTable, root: TreeRoot, ownPid: number): TreePlan {
  const eligible = (pid: number): boolean => pid > LAST_SYSTEM_PID && pid !== ownPid
  if (!eligible(root.pid)) return EMPTY_PLAN
  const rootRow = table.rows.get(root.pid)
  const ours =
    rootRow !== undefined &&
    ((root.startedAt === null && root.held) || rootRow.startedAt === root.startedAt)
  const since = ours ? rootRow.startedAt : root.startedAt
  if (since === null) return EMPTY_PLAN
  // A process that took the root's pid later is a stranger, and so are the children it started.
  const before = ours || rootRow === undefined ? Infinity : rootRow.startedAt
  const top = ours
    ? [rootRow]
    : (table.children.get(root.pid) ?? []).filter(
        (row) => eligible(row.pid) && row.startedAt >= since && row.startedAt < before
      )
  const visited = new Set(top.map((row) => row.pid))
  const order = [...top]
  for (let index = 0; index < order.length; index++) {
    const parent = order[index]
    for (const row of table.children.get(parent.pid) ?? []) {
      if (visited.has(row.pid) || !eligible(row.pid) || row.startedAt < parent.startedAt) continue
      visited.add(row.pid)
      order.push(row)
    }
  }
  return {
    members: order.reverse(),
    taskkillRoots: ours ? [root.pid] : top.map((row) => row.pid)
  }
}

/** taskkill by absolute path, so no PATH entry or shim stands in for it. */
export function taskkillCommand(
  env: NodeJS.ProcessEnv,
  pids: readonly number[]
): { command: string; args: string[] } {
  const systemRoot = env['SystemRoot'] || 'C:\\Windows'
  return {
    command: win32.join(systemRoot, 'System32', 'taskkill.exe'),
    args: [...pids.flatMap((pid) => ['/PID', String(pid)]), '/T', '/F']
  }
}

export type StopTree = (root: TreeRoot) => Promise<void>

export interface WindowsStopDeps {
  readTable: () => Promise<ProcessTable>
  run: (command: string, args: readonly string[], options: { timeout: number }) => Promise<unknown>
  kill: (pid: number) => void
  isAlive: (pid: number) => boolean
  /** Stops the held child through its handle when taskkill cannot. */
  killDirect?: () => void
  env: NodeJS.ProcessEnv
  ownPid: number
}

const systemDeps: WindowsStopDeps = {
  readTable: readProcessTable,
  run: runFile,
  kill: (pid) => process.kill(pid),
  isAlive: (pid) => {
    try {
      process.kill(pid, 0)
      return true
    } catch (error) {
      return !hasCode(error, 'ESRCH')
    }
  },
  env: process.env,
  ownPid: process.pid
}

const TASKKILL_TIMEOUT_MS = 5000
const POLL_MS = 50
const STOP_TIMEOUT_MS = 4000

/**
 * Stops `root` and what it started. A root that is not held is never stopped on an unproven pid: when the
 * process table cannot be read, this rejects with its ProcessTableError and kills nothing.
 */
export async function stopWindowsTree(
  root: TreeRoot,
  overrides: Partial<WindowsStopDeps> = {}
): Promise<void> {
  const deps: WindowsStopDeps = { ...systemDeps, ...overrides }
  const taskkill = async (pids: readonly number[]): Promise<void> => {
    const { command, args } = taskkillCommand(deps.env, pids)
    try {
      await deps.run(command, args, { timeout: TASKKILL_TIMEOUT_MS })
    } catch (error) {
      // Only the exit code: the error's message and output name other processes.
      const code = error instanceof Error && 'code' in error ? error.code : undefined
      console.warn('Stopping a process tree with taskkill failed', { code })
      if (root.held) deps.killDirect?.()
    }
  }

  let table: ProcessTable
  try {
    table = await deps.readTable()
  } catch (error) {
    if (!root.held) throw error
    console.warn('Reading the process table failed; stopping without it', error)
    await taskkill([root.pid])
    return
  }
  // A held root's start time comes from this first table, so later reads cannot mistake a newcomer for it.
  const rootWithStart = {
    ...root,
    startedAt: root.startedAt ?? table.rows.get(root.pid)?.startedAt ?? null
  }
  let plan = planTreeStop(table, rootWithStart, deps.ownPid)
  if (plan.members.length === 0) return
  await taskkill(plan.taskkillRoots)

  const anyAlive = (): boolean => plan.members.some((row) => deps.isAlive(row.pid))
  if (!anyAlive()) return
  const reread = await deps.readTable().catch((error: unknown) => {
    console.warn('Reading the process table again failed; killing no survivor', error)
    return null
  })
  if (reread) {
    plan = planTreeStop(reread, rootWithStart, deps.ownPid)
    for (const row of plan.members) killSurvivor(deps, row.pid)
  }
  for (let elapsed = 0; elapsed < STOP_TIMEOUT_MS; elapsed += POLL_MS) {
    await sleep(POLL_MS)
    if (!anyAlive()) return
  }
  // A pid that still answers may already belong to a newcomer; only the table can say.
  const last = await deps.readTable().catch((error: unknown) => {
    console.warn('Reading the process table after the stop failed', error)
    return null
  })
  if (last && planTreeStop(last, rootWithStart, deps.ownPid).members.length === 0) return
  throw new ProcessGroupTerminationError(t('errors.agentStopTimeout'))
}

function killSurvivor(deps: WindowsStopDeps, pid: number): void {
  try {
    deps.kill(pid)
  } catch (error) {
    if (!hasCode(error, 'ESRCH')) console.warn('Killing a surviving process failed', { pid, error })
  }
}
