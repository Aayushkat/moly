import { runFileSync } from '../process/spawn'
import type { AgentProcess } from '../../shared/types'
import { t } from '../../renderer/src/strings/t'
import type { StateStore } from '../store'
import { terminateProcessGroup } from './process-group'
import { splitLines } from '../../shared/lines'
import type { Platform } from '../../shared/platform'
import { identityIn, ProcessTableError, readProcessTable } from '../process/process-table'
import { stopWindowsTree, type StopTree } from '../process/windows-tree'

export const AGENT_GROUP_MARKER = 'MOLY_AGENT_GROUP_ID'

function sameProcess(a: AgentProcess, b: AgentProcess): boolean {
  return a.pid === b.pid && a.token === b.token
}

/** Adds the record, or replaces the one with its pid and token. */
export async function rememberAgentProcess(store: StateStore, record: AgentProcess): Promise<void> {
  store.update((state) => {
    state.agentProcesses = [
      ...state.agentProcesses.filter((entry) => !sameProcess(entry, record)),
      record
    ]
  })
  await store.flush()
}

/** On Windows, adds the start time that tells this process apart from a later one with its pid. */
export async function withStartTime(
  record: AgentProcess,
  platform: Platform,
  read = readProcessTable
): Promise<AgentProcess> {
  if (platform === 'mac') return record
  try {
    const identity = identityIn(await read(), record.pid)
    if (identity) return { ...record, startedAt: identity.startedAt }
    console.warn('An agent process is not in the process table: it exited or has no start time')
  } catch (error) {
    console.warn('Reading the start time of an agent process failed', error)
  }
  return record
}

export async function forgetAgentProcess(store: StateStore, record: AgentProcess): Promise<void> {
  store.update((state) => {
    state.agentProcesses = state.agentProcesses.filter((entry) => !sameProcess(entry, record))
  })
  await store.flush()
}

/** Stops what the last run's agents left. Throws instead of starting while one may still be running. */
export async function sweepAgentProcesses(
  store: StateStore,
  on: Platform,
  stopTree: StopTree = stopWindowsTree
): Promise<void> {
  if (on === 'windows') return sweepWindowsTrees(store, stopTree)
  for (const record of store.get().agentProcesses) {
    await terminateProcessGroup(record.pid, () => ownsGroup(record))
    await forgetAgentProcess(store, record)
  }
}

// Concurrent, so the stops share one table read. A stop that failed keeps its record for the next start.
async function sweepWindowsTrees(store: StateStore, stopTree: StopTree): Promise<void> {
  const records = store.get().agentProcesses
  const stops = await Promise.allSettled(
    records.map(async ({ pid, startedAt }) => {
      if (startedAt === undefined) {
        console.warn(
          'An agent process from the last run has no recorded start time; it was not stopped',
          { pid }
        )
        return
      }
      await stopTree({ pid, startedAt, held: false })
    })
  )
  const failures: unknown[] = []
  for (const [index, stop] of stops.entries()) {
    if (stop.status === 'fulfilled') await forgetAgentProcess(store, records[index])
    else failures.push(stop.reason)
  }
  const unreadable = failures.find((reason) => reason instanceof ProcessTableError)
  if (unreadable) throw new Error(t('errors.agentProcessInspectionFailed'), { cause: unreadable })
  if (failures.length > 0) throw failures[0]
}

// The marker survives in descendants when stdin EOF has already ended the group leader.
function ownsGroup(record: AgentProcess): boolean {
  let output: string
  try {
    output = runFileSync('/bin/ps', ['eww', '-axo', 'pgid=,command='], {
      timeout: 5000,
      maxBuffer: 16 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'pipe']
    })
  } catch {
    // ps includes other processes' environments; never expose its output in an error.
    throw new Error(t('errors.agentProcessInspectionFailed'))
  }
  return groupOwnedBy(output, record)
}

export function groupOwnedBy(psOutput: string, record: AgentProcess): boolean {
  return splitLines(psOutput).some((line) => {
    const [group, ...command] = line.trim().split(/\s+/)
    return Number(group) === record.pid && command.includes(`${AGENT_GROUP_MARKER}=${record.token}`)
  })
}
