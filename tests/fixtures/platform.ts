import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { delimiter, dirname, join } from 'node:path'
import { diskFiles } from '../../src/main/agents/find-cli'
import { normaliseEnvNames } from '../../src/main/env/env-names'
import { findGitBash } from '../../src/main/git-bash'
import { hostPlatform } from '../test-home'

// The one place in tests/ that spells the macOS system folders and shell.

export const onMac = hostPlatform === 'mac'
export const onWindows = hostPlatform === 'windows'

/** A PATH value of `dirs`, joined the way this system joins them. */
export function pathOf(...dirs: string[]): string {
  return dirs.join(delimiter)
}

/** The system folders a child needs, without the developer's own tools; on Windows also node's and git's. */
export function systemPath(): string {
  if (onMac) return pathOf('/usr/bin', '/bin')
  const env = normaliseEnvNames(process.env, 'windows')
  const folders = (env['PATH'] ?? '').split(delimiter)
  const git = folders.find((folder) => existsSync(join(folder, 'git.exe')))
  const system32 = join(env['SYSTEMROOT'] ?? 'C:\\Windows', 'System32')
  return pathOf(system32, dirname(process.execPath), ...(git === undefined ? [] : [git]))
}

/** The sh that runs a command line: /bin/sh on macOS, Git Bash on Windows. */
export async function shell(): Promise<string> {
  if (onMac) return '/bin/sh'
  const env = normaliseEnvNames(process.env, 'windows')
  const deps = { platform: 'windows' as const, env, realHome: homedir(), ...diskFiles }
  const found = await findGitBash(env['PATH'] ?? '', deps)
  if (found === null) throw new Error('Git for Windows is needed to run these tests')
  return found.bash
}
