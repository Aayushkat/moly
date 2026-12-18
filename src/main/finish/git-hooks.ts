import { randomUUID } from 'node:crypto'
import { chmod, lstat, mkdir, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { messageOf } from '../../shared/errors'
import type { Platform } from '../../shared/platform'
import { t, tEnglish, type StringKey } from '../../renderer/src/strings/t'
import { renameHeld } from '../busy-file'
import { KeyedQueue } from '../keyed-queue'
import { shellQuote, shPath } from '../shell-quote'
import { CODEX_WRAPPER_DROPS, SHIM_NAMES, type GuardName } from '../guards/decide'
import { cmdLauncher } from '../guards/launcher-cmd'
import { shLauncher } from '../guards/launcher-sh'

export const CLIENT_HOOKS = [
  'applypatch-msg',
  'pre-applypatch',
  'post-applypatch',
  'pre-commit',
  'pre-merge-commit',
  'prepare-commit-msg',
  'commit-msg',
  'post-commit',
  'pre-rebase',
  'post-checkout',
  'post-merge',
  'pre-push',
  'reference-transaction',
  'pre-auto-gc',
  'post-rewrite',
  'sendemail-validate',
  'post-index-change',
  'push-to-checkout'
] as const

/** What installGuards writes into the shims folder: the guards PATH finds under the real names. */
export function shimFileNames(platform: Platform): readonly string[] {
  return platform === 'windows' ? SHIM_NAMES.flatMap((name) => [name, `${name}.cmd`]) : SHIM_NAMES
}

/**
 * The system the guards are written for. Windows also gets the no-op helpers: GIT_ASKPASS and
 * SSH_ASKPASS for skill sources, and the sign-in check's BROWSER.
 */
export type GuardSystem =
  { platform: 'mac' } | { platform: 'windows'; noPromptFile: string; noBrowserFile: string }

/** The launchers that run this Moly's guard policy: the shims and the Codex wrapper. */
export interface GuardLaunchers {
  system: GuardSystem
  shimsDir: string
  codexWrapperFile: string
  /** Moly's executable and the guard policy script it runs in Node mode. */
  policy: { runner: string; script: string }
}

export async function installGuards(
  o: GuardLaunchers & {
    hooksDir: string
    hookSource: string
    codexRulesSource: string
    codexRulesFile: string
  }
): Promise<void> {
  await asInstallFailure(async () => {
    await mkdir(o.hooksDir, { recursive: true })
    const hook = (await readFile(o.hookSource, 'utf8'))
      .replaceAll('\r\n', '\n')
      .replace(/__([A-Z_]+)_MESSAGE__/g, (_, key: string) =>
        tEnglish(HOOK_MESSAGES[key], { branch: '\0branch\0', policy: '\0policy\0' })
          .split('\0')
          .map((part, index) => (index % 2 === 0 ? shellQuote(part) : `"$${part}"`))
          .join('')
      )
    // Copies, not symlinks: Windows makes a symlink only in Developer Mode. The script reads its
    // hook name from $0, so every copy behaves as its name says.
    for (const name of ['molylab-hook', ...CLIENT_HOOKS])
      await writeExecutable(join(o.hooksDir, name), hook)
    await writeLaunchers(o)
    if (o.system.platform === 'windows') {
      await writeExecutable(o.system.noPromptFile, '#!/bin/sh\nexit 1\n')
      await writeExecutable(o.system.noBrowserFile, '@exit /b 0\r\n')
    }
    await rm(join(o.shimsDir, 'guard.sh'), { force: true })
    // Agents may read the rules file, so its notes live here. Prefix rules match leading words only:
    // the sudo-with-pmset rules are best-effort, and the lid setting's sudoers grant of the two
    // pmset commands is the boundary.
    await mkdir(dirname(o.codexRulesFile), { recursive: true })
    const rules = (await readFile(o.codexRulesSource, 'utf8')).replaceAll(
      '__REFUSED_MESSAGE__',
      () => JSON.stringify(tEnglish('isolation.refused'))
    )
    await replaceAtomically(o.codexRulesFile, (temp) => writeFile(temp, rules))
  })
}

const launcherGuard = new KeyedQueue()

/**
 * Rewrites every launcher whose text is not the one for this Moly's executable and policy script,
 * as another Moly writing the same folders leaves them; true when any file was rewritten. Agent
 * starts call it, one at a time; installGuards writes the same files before any start can run.
 * Another process is not serialised: each file is replaced by an atomic rename, so it stays whole.
 */
export function restoreLaunchers(o: GuardLaunchers): Promise<boolean> {
  return launcherGuard.run('launchers', () => asInstallFailure(() => writeLaunchers(o)))
}

async function asInstallFailure<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work()
  } catch (cause) {
    throw new Error(t('isolation.installFailed', { message: messageOf(cause) }), { cause })
  }
}

// On Windows each shim has an sh twin beside its .cmd, the layout npm's own shims use: Git Bash runs
// the extensionless file, PowerShell and cmd the .cmd. The Codex wrapper there is codex.cmd alone.
async function writeLaunchers(o: GuardLaunchers): Promise<boolean> {
  for (const dir of [o.shimsDir, dirname(o.codexWrapperFile)]) await mkdir(dir, { recursive: true })
  const { system } = o
  const unavailable = tEnglish('isolation.guardUnavailable')
  const shGuard = async (
    name: GuardName,
    target: string,
    drop: readonly string[]
  ): Promise<boolean> =>
    writeExecutable(
      target,
      shLauncher({
        runner: shPath(o.policy.runner, system.platform),
        policy: shPath(o.policy.script, system.platform),
        name,
        ownDir: await realpath(dirname(target)),
        drop,
        unavailable
      })
    )
  const cmdGuard = (name: GuardName, target: string): Promise<boolean> =>
    writeExecutable(
      target,
      cmdLauncher({
        runner: o.policy.runner,
        policy: o.policy.script,
        name,
        ownDir: dirname(target),
        unavailable
      })
    )
  let changed = false
  for (const name of SHIM_NAMES) {
    changed = (await shGuard(name, join(o.shimsDir, name), SHIM_DROPS)) || changed
    if (system.platform === 'windows')
      changed = (await cmdGuard(name, join(o.shimsDir, `${name}.cmd`))) || changed
  }
  const wrapper =
    system.platform === 'windows'
      ? await cmdGuard('codex-wrapper', o.codexWrapperFile)
      : await shGuard('codex-wrapper', o.codexWrapperFile, [...SHIM_DROPS, ...CODEX_WRAPPER_DROPS])
  return wrapper || changed
}

const HOOK_MESSAGES: Record<string, StringKey> = {
  PUSH: 'mergeGuards.push',
  UPDATE: 'mergeGuards.update'
}

const SHIM_DROPS = ['ELECTRON_RUN_AS_NODE']

// An unchanged file is left in place: a running cmd re-reads its batch file by offset. A symlink
// is replaced, never written through, even when it points at the same text. True when written.
async function writeExecutable(target: string, text: string): Promise<boolean> {
  const regular = (await lstat(target).catch(() => null))?.isFile() === true
  if (regular && (await readFile(target, 'utf8')) === text) {
    await chmod(target, 0o755)
    return false
  }
  await replaceAtomically(target, async (temp) => {
    await writeFile(temp, text)
    await chmod(temp, 0o755)
  })
  return true
}

async function replaceAtomically(
  target: string,
  create: (temp: string) => Promise<void>
): Promise<void> {
  const temp = `${target}.${process.pid}.${randomUUID()}`
  try {
    await create(temp)
    await renameHeld(temp, target)
  } finally {
    await rm(temp, { force: true })
  }
}
