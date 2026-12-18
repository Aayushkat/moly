import { existsSync, renameSync } from 'node:fs'
import { rename, rm } from 'node:fs/promises'
import { setTimeout as wait } from 'node:timers/promises'
import type { Platform } from '../shared/platform'
import { isHeld } from './errno'
import { platform as systemPlatform } from './platform'

const RENAME_WAITS = [50, 100, 150, 200, 250]
// Node waits retries × retryDelay before each retry of a held entry: 0.1 s up to 0.8 s, 3.6 s in all.
const RM_RETRIES = 8

interface BusyDeps {
  platform?: Platform
  sleep?: (ms: number) => Promise<void>
}

const renameWaits = (platform: Platform): readonly number[] =>
  platform === 'windows' ? RENAME_WAITS : []

// The wait before the next attempt, or the error itself when it is not a held file or no wait is left.
function nextWait(error: unknown, next: number | undefined, platform: Platform): number {
  if (next === undefined || !isHeld(error, platform)) throw error
  return next
}

/** Renames, again after each wait while Windows holds a file; the last error is rethrown as is. */
export async function renameHeld(
  from: string,
  to: string,
  deps: BusyDeps & { rename?: (from: string, to: string) => Promise<void> } = {}
): Promise<void> {
  const platform = deps.platform ?? systemPlatform
  const move = deps.rename ?? rename
  const sleep = deps.sleep ?? wait
  const waits = renameWaits(platform)
  for (let attempt = 0; ; attempt++) {
    try {
      await move(from, to)
      return
    } catch (error) {
      await sleep(nextWait(error, waits[attempt], platform))
    }
  }
}

function blockFor(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
}

/** `renameHeld` for sync callers: it blocks the thread while it waits, so only on Windows and at most 750 ms. */
export function renameHeldSync(
  from: string,
  to: string,
  deps: {
    platform?: Platform
    sleep?: (ms: number) => void
    rename?: (from: string, to: string) => void
  } = {}
): void {
  const platform = deps.platform ?? systemPlatform
  const move = deps.rename ?? renameSync
  const sleep = deps.sleep ?? blockFor
  const waits = renameWaits(platform)
  for (let attempt = 0; ; attempt++) {
    try {
      move(from, to)
      return
    } catch (error) {
      sleep(nextWait(error, waits[attempt], platform))
    }
  }
}

/** Whether a git lock file is gone; on Windows a scanner can keep one a moment after git let go of it. */
export async function lockGone(
  path: string,
  deps: BusyDeps & { present?: (path: string) => boolean } = {}
): Promise<boolean> {
  const present = deps.present ?? existsSync
  const sleep = deps.sleep ?? wait
  for (const ms of renameWaits(deps.platform ?? systemPlatform)) {
    if (!present(path)) return true
    await sleep(ms)
  }
  return !present(path)
}

type RemoveOptions = Parameters<typeof rm>[1]

/**
 * Removes a folder and everything in it; a missing folder is fine. On Windows Node retries an entry
 * another program holds (EBUSY, EPERM, and ENOTEMPTY for a child deleted while a handle was open).
 */
export function removeFolder(
  path: string,
  deps: { platform?: Platform; rm?: (path: string, options: RemoveOptions) => Promise<void> } = {}
): Promise<void> {
  const remove = deps.rm ?? rm
  const maxRetries = (deps.platform ?? systemPlatform) === 'windows' ? RM_RETRIES : 0
  return remove(path, { recursive: true, force: true, maxRetries, retryDelay: 100 })
}
