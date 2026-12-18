import { existsSync } from 'node:fs'
import { userInfo } from 'node:os'
import { t } from '../../renderer/src/strings/t'
import type { PromptOutcome } from '../../shared/types'
import { stderrOf } from '../git'
import { runFile } from '../process/spawn'
import { shellQuote } from '../shell-quote'
import { DISABLESLEEP_ARGS, PMSET, SUDOERS_FILE, sudoersLine } from './mac-sleep'

/** Runs a program with these arguments; rejects with Node's execFile error when it fails or exits non-zero. */
export type RunProgram = (
  file: string,
  args: readonly string[],
  options?: { timeout?: number; signal?: AbortSignal }
) => Promise<unknown>

const OSASCRIPT = '/usr/bin/osascript'
const SUDO = '/usr/bin/sudo'

export const systemRunProgram: RunProgram = runFile

// The root script and the prompt reach AppleScript as arguments, never inside an AppleScript string, so
// the only quoting is the shell's, done by shellQuote.
const ADMIN_SCRIPT = [
  'on run argv',
  'do shell script (item 1 of argv) with prompt (item 2 of argv) with administrator privileges',
  'end run'
]

// osascript's own error number when the author dismisses the prompt.
const CANCELLED = /\(-128\)\s*$/
// osascript wraps the script's error as "0:94: execution error: <what the script printed> (<exit code>)".
const OSASCRIPT_ERROR = /^\d+:\d+: execution error: ([\s\S]*?)(?: \(-?\d+\))?$/

async function runAsAdministrator(
  run: RunProgram,
  script: string,
  signal: AbortSignal
): Promise<PromptOutcome> {
  const args = [
    ...ADMIN_SCRIPT.flatMap((line) => ['-e', line]),
    script,
    t('settings.macSleepPermissionPrompt')
  ]
  // No timeout: the administrator prompt waits for the author as long as they take. The caller aborts
  // it on Quit, so the prompt does not outlive Moly.
  try {
    await run(OSASCRIPT, args, { signal })
    return 'done'
  } catch (error) {
    if (signal.aborted) return 'cancelled'
    const stderr = stderrOf(error)
    if (CANCELLED.test(stderr)) return 'cancelled'
    const detail = OSASCRIPT_ERROR.exec(stderr)?.[1] ?? stderr
    throw new Error(t('errors.macSleepPermissionFailed', { detail: detail || failureOf(error) }), {
      cause: error
    })
  }
}

// An exit code, a start error code such as ENOENT (errno's codeOf reads only these), or the signal
// that ended the program.
function failureOf(error: unknown): string {
  if (!(error instanceof Error)) return 'UNKNOWN'
  if ('code' in error && error.code != null) return String(error.code)
  if ('signal' in error && typeof error.signal === 'string') return error.signal
  return 'UNKNOWN'
}

/**
 * The root script that puts the sudoers line in place: written to a fresh temporary file, checked by
 * visudo, made root:wheel 0440 and only then moved over SUDOERS_FILE. The temporary file goes on exit,
 * whichever step failed.
 */
export function installScript(user: string): string {
  const steps = [
    `printf %s ${shellQuote(sudoersLine(user))} > "$tmp"`,
    '/usr/sbin/visudo -c -f "$tmp"',
    '/usr/sbin/chown root:wheel "$tmp"',
    '/bin/chmod 0440 "$tmp"',
    `/bin/mv -f "$tmp" ${shellQuote(SUDOERS_FILE)}`
  ]
  return [
    'tmp=$(/usr/bin/mktemp /tmp/molylab-lid.XXXXXX) || exit 1',
    `trap '/bin/rm -f "$tmp"' EXIT`,
    steps.join(' && ')
  ].join('\n')
}

/** Asks once for the administrator password, in macOS' own prompt, to let `user` switch sleep. */
export async function installSleepPermission(
  run: RunProgram,
  signal: AbortSignal,
  user = userInfo().username
): Promise<PromptOutcome> {
  return runAsAdministrator(run, installScript(user), signal)
}

/**
 * Deletes the permission through the same prompt. While Moly holds sleep off it switches sleep back on
 * first, in the same root script: without the permission Moly could not do it afterwards.
 */
export async function removeSleepPermission(
  run: RunProgram,
  heldByMoly: boolean,
  signal: AbortSignal
): Promise<PromptOutcome> {
  const remove = `/bin/rm -f ${shellQuote(SUDOERS_FILE)}`
  const restore = [PMSET, ...DISABLESLEEP_ARGS.on].join(' ')
  return runAsAdministrator(run, heldByMoly ? `${restore} && ${remove}` : remove, signal)
}

/**
 * Whether Moly's permission is in place and sudo lets it switch sleep both ways; never prompts. -k sets
 * aside a cached sudo password, which would otherwise pass for permission. The file must exist too: with
 * any unrelated NOPASSWD rule, sudo lists commands an admin may run only with a password.
 */
export async function sleepPermissionAllowed(
  run: RunProgram,
  exists: (path: string) => boolean = existsSync
): Promise<boolean> {
  if (!exists(SUDOERS_FILE)) return false
  try {
    for (const args of [DISABLESLEEP_ARGS.off, DISABLESLEEP_ARGS.on]) {
      await run(SUDO, ['-k', '-n', '-l', PMSET, ...args], { timeout: 10_000 })
    }
    return true
  } catch (error) {
    // sudo -l exits 1 both when the command is not allowed and when it would need a password.
    if (error instanceof Error && 'code' in error && typeof error.code === 'number') return false
    throw new Error(t('errors.macSleepPermissionUnreadable', { code: failureOf(error) }), {
      cause: error
    })
  }
}
