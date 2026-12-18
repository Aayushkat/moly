import { setTimeout as sleep } from 'node:timers/promises'
import { t } from '../../renderer/src/strings/t'
import { hasCode } from '../errno'

// Children are spawned `detached`, so each leads its own process group and a negative pid
// reaches every process it started. ESRCH means the group is gone; macOS answers EPERM for a
// group left with only unreaped zombies. Either way nothing is left to signal, and it returns false.
function signalProcessGroup(pid: number | undefined, signal: NodeJS.Signals | 0): boolean {
  if (pid === undefined) return false
  try {
    process.kill(-pid, signal)
    return true
  } catch (error) {
    const code = error instanceof Error && 'code' in error ? error.code : undefined
    if (code !== 'ESRCH' && code !== 'EPERM') throw error
    return false
  }
}

/** SIGKILL to the whole group at once, with no grace period. */
export function killProcessGroup(pid: number): void {
  try {
    process.kill(-pid, 'SIGKILL')
  } catch (error) {
    // The group is gone by now; its exit is on the way.
    if (!hasCode(error, 'ESRCH')) throw error
  }
}

export class ProcessGroupTerminationError extends Error {}

const KILL_GRACE_MS = 2000
const POLL_MS = 50
const STOP_TIMEOUT_MS = 2 * KILL_GRACE_MS

export async function terminateProcessGroup(
  pid: number | undefined,
  ownsGroup: () => boolean = () => true
): Promise<void> {
  if (!ownsGroup()) return
  if (!signalProcessGroup(pid, 'SIGTERM')) return
  for (let elapsed = 0; elapsed < STOP_TIMEOUT_MS; elapsed += POLL_MS) {
    await sleep(POLL_MS)
    if (!signalProcessGroup(pid, 0)) return
    if (elapsed + POLL_MS === KILL_GRACE_MS) {
      if (!ownsGroup()) return
      signalProcessGroup(pid, 'SIGKILL')
    }
  }
  throw new ProcessGroupTerminationError(t('errors.agentStopTimeout'))
}
