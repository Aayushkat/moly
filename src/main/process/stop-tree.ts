import type { Platform } from '../../shared/platform'
import { terminateProcessGroup } from '../agents/process-group'
import { platform } from '../platform'
import type { ChildProcess } from './spawn'
import { stopWindowsTree } from './windows-tree'

/**
 * Stops `child` and what it started: its process group on macOS, its tree on Windows. `startedAt` is the
 * child's recorded start time; without it, a child that already exited on Windows leaves its tree alone,
 * because nothing proves its pid still leads to it.
 */
export async function stopProcessTree(
  child: ChildProcess,
  startedAt?: number,
  on: Platform = platform
): Promise<void> {
  if (on === 'mac') return terminateProcessGroup(child.pid)
  const { pid } = child
  if (pid === undefined) return
  const held = child.exitCode === null && child.signalCode === null
  if (!held && startedAt === undefined) return
  await stopWindowsTree(
    { pid, startedAt: startedAt ?? null, held },
    { killDirect: () => child.kill() }
  )
}
