import { t } from '../../renderer/src/strings/t'
import type { PowerSource } from '../../shared/types'
import { choiceSources, type LidChoice } from './lid-plan'

/** Which way macOS' sleep switch goes: sleep off, or back on. */
export type SleepSwitch = 'off' | 'on'

export const PMSET = '/usr/bin/pmset'

// sudo skips drop-ins whose names contain a dot, so this name has none.
export const SUDOERS_FILE = '/etc/sudoers.d/molylab-lid'

/** The pmset arguments for each switch; the sudoers line allows exactly these and nothing else. */
export const DISABLESLEEP_ARGS: Record<SleepSwitch, readonly string[]> = {
  off: ['-a', 'disablesleep', '1'],
  on: ['-a', 'disablesleep', '0']
}

// A macOS short name as the Users & Groups pane makes it. Lowercase only, because sudoers reads an
// all-uppercase word as an alias; no character sudoers treats as syntax (space , : = ! # % ( \ ").
const SAFE_USER = /^[a-z_][a-z0-9_.-]*$/

/** The one sudoers line that lets `user` run only the two pmset switches as root without a password. */
export function sudoersLine(user: string): string {
  if (!SAFE_USER.test(user)) throw new Error(t('errors.macUserNameUnsafe', { user }))
  const commands = [DISABLESLEEP_ARGS.off, DISABLESLEEP_ARGS.on].map((args) =>
    [PMSET, ...args].join(' ')
  )
  return `${user} ALL=(root) NOPASSWD: ${commands.join(', ')}\n`
}

// pmset may print this header with no SleepDisabled line under it; sleep is then not switched off.
const SYSTEM_WIDE = /^System-wide power settings:$/m
const SLEEP_DISABLED = /^[ \t]*SleepDisabled\b(.*)$/m

/** Whether `pmset -g` reports sleep switched off; throws when the output is not pmset's. */
export function parseSleepDisabled(output: string): boolean {
  const value = SLEEP_DISABLED.exec(output)?.[1]?.trim()
  if (value === undefined && SYSTEM_WIDE.test(output)) return false
  if (value !== '0' && value !== '1') throw new Error(t('errors.macSleepUnreadable'))
  return value === '1'
}

/** Whether the choice keeps Mac sleep off on this power source. */
export function sleepWanted(choice: LidChoice, power: PowerSource): boolean {
  return choiceSources(choice).includes(power)
}
