import { appendFileSync } from 'node:fs'
import { setTimeout as sleep } from 'node:timers/promises'
import { t } from '../../renderer/src/strings/t'
import { messageOf } from '../../shared/errors'
import { isAlive } from '../self-update/install-ops'
import { holderAlive, lidHoldersDir } from './lid-holders'
import { lidSystem } from './lid-system'
import { restoredEvent } from './lid-log'
import { restoreAbandonedLid, watchdogArgs, watchedEnd, type WatchdogArgs } from './lid-watchdog'

// Run as Node by Moly's own executable. `<pid> <started at> <log>`: started detached by Moly while it holds
// the lid, it waits for that Moly to end and puts the lid back if Moly did not. `--restore`: run by the
// uninstaller.
async function main(args: WatchdogArgs): Promise<void> {
  if (args.kind === 'watch') {
    await watchedEnd(args.moly, { running: isAlive, alive: holderAlive, sleep: (ms) => sleep(ms) })
  }
  const lid = lidSystem(process.env)
  const restored = restoreAbandonedLid(
    {
      lid,
      holders: lidHoldersDir(lid.backupFile),
      alive: holderAlive,
      running: isAlive,
      unreadable: (error) => log(args, messageOf(error))
    },
    args.kind === 'watch' ? args.moly.pid : null
  )
  // A process run as Node cannot tell the power source, so the line has none.
  if (restored) log(args, `lid ${restoredEvent('watchdog', restored)}`)
}

// Into the start.log of the Moly it watched, for the diagnostics export; the uninstaller has no log. A
// log that cannot be written never keeps the lid from going back.
function log(args: WatchdogArgs, line: string): void {
  const stamped = `${new Date().toISOString()} ${line}\n`
  if (args.kind === 'watch') {
    try {
      appendFileSync(args.log, stamped, { mode: 0o600 })
      return
    } catch (error) {
      process.stderr.write(`${messageOf(error)}\n`)
    }
  }
  process.stderr.write(stamped)
}

// The uninstaller ignores the exit code, so an update never fails over the lid.
const args = watchdogArgs(process.argv.slice(2))
if (!args) {
  process.stderr.write(`${t('errors.lidWatchdogArguments')}\n`)
  process.exit(1)
}
main(args).catch((error: unknown) => {
  log(args, `lid watchdog failed: ${messageOf(error)}`)
  process.exit(1)
})
