import { t } from '../../renderer/src/strings/t'
import { codeOf, exitStatus } from '../errno'
import { runFileSync, spawnProcess, type ChildProcess } from '../process/spawn'
import { shellQuote } from '../shell-quote'
import { DISABLESLEEP_ARGS, parseSleepDisabled, PMSET } from './mac-sleep'

/** Runs a program synchronously and returns its stdout; throws execFileSync's error when it fails. */
export type RunSync = (file: string, args: readonly string[]) => string

export type SleepSwitchOutcome = 'switched' | 'refused'

const SUDO = '/usr/bin/sudo'

// The main thread waits on these, so a hung sudo or pmset must not freeze Moly for long.
const PMSET_TIMEOUT_MS = 3_000

export const systemRunSync: RunSync = (file, args) =>
  runFileSync(file, args, { timeout: PMSET_TIMEOUT_MS, stdio: ['ignore', 'pipe', 'pipe'] })

// -n never prompts: without the sudoers drop-in sudo fails at once instead of asking for a password.
function sudoPmset(to: 'off' | 'on'): string[] {
  return ['-n', PMSET, ...DISABLESLEEP_ARGS[to]]
}

export function readSleepDisabled(run: RunSync): boolean {
  let output: string
  try {
    output = run(PMSET, ['-g'])
  } catch (error) {
    throw commandFailed('pmset', error)
  }
  return parseSleepDisabled(output)
}

/**
 * Switches Mac sleep off or back on without ever prompting. Synchronous so Quit can switch it back on
 * before Moly exits; 'refused' when sudo will not run pmset without a password.
 */
export function switchSleep(run: RunSync, to: 'off' | 'on'): SleepSwitchOutcome {
  try {
    run(SUDO, sudoPmset(to))
    return 'switched'
  } catch (error) {
    if (passwordRequired(error)) return 'refused'
    throw commandFailed('sudo pmset', error)
  }
}

// What sudo -n prints and exits with when no rule lets it run the command without a password.
function passwordRequired(error: unknown): boolean {
  const stderr = error instanceof Error && 'stderr' in error ? String(error.stderr) : ''
  return exitStatus(error) === 1 && /^sudo: a password is required$/m.test(stderr)
}

function commandFailed(command: string, error: unknown): Error {
  const code = String(exitStatus(error) ?? codeOf(error))
  return new Error(t('errors.macSleepCommandFailed', { command, code }), { cause: error })
}

/** Starts a program that outlives Moly, with its input a pipe from Moly and its output dropped. */
export type SpawnWatchdog = (command: string, args: readonly string[]) => ChildProcess

export const systemSpawnWatchdog: SpawnWatchdog = (command, args) =>
  spawnProcess(command, args, { detached: true, stdio: ['pipe', 'ignore', 'ignore'] })

// `read` returns only at end of input, and Moly never writes: the pipe's write end closes when Moly
// exits or crashes, whatever its pid becomes later. Then sudo, which never prompts, switches sleep on,
// and the marker goes with it so a later start never takes sleep the user switched off for Moly's.
function watchdogScript(marker: string): string {
  const switchOn = [SUDO, ...sudoPmset('on')].join(' ')
  return `read -r _; ${switchOn} && exec /bin/rm -f -- ${shellQuote(marker)}`
}

/**
 * Starts a process that switches Mac sleep back on and deletes `marker` once Moly is gone, killed or
 * crashed. Calls `lost`
 * when the watchdog ends while Moly runs. The returned stop ends it without switching anything.
 *
 * It switches sleep on whoever switched it off, so start it just before Moly switches sleep off and
 * stop it once Moly has switched sleep back on or failed to switch it off: sleep the user switched off
 * stays theirs, and no watchdog switches sleep on under a later Moly.
 */
export function startSleepWatchdog(
  spawnChild: SpawnWatchdog,
  marker: string,
  lost: () => void
): () => void {
  const child = spawnChild('/bin/sh', ['-c', watchdogScript(marker)])
  // A spawn that fails for want of file descriptors makes no pipe.
  const closeInput = (): void => {
    child.stdin?.destroy()
  }
  const ended = (): void => {
    child.removeAllListeners()
    closeInput()
    lost()
  }
  child.once('error', ended).once('exit', ended)
  return () => {
    child.removeAllListeners()
    // Killed before its input closes, so the shell never reaches sudo.
    child.kill('SIGKILL')
    closeInput()
  }
}
