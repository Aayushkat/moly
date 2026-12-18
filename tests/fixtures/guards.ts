import { join, resolve } from 'node:path'
import type { CliCommand } from '../../src/main/agents/cli-command'
import type { installGuards } from '../../src/main/finish/git-hooks'
import { exec } from './git'
import { guardPolicy } from './guard-policy'
import { onMac, shell } from './platform'

// Where installGuards writes the hooks, shims and Codex files for a test rooted at root, for the
// system the tests run on.
export function guardPaths(root: string): Parameters<typeof installGuards>[0] {
  const guards = join(root, 'guards')
  return {
    system: onMac
      ? { platform: 'mac' }
      : {
          platform: 'windows',
          noPromptFile: join(guards, 'no-prompt'),
          noBrowserFile: join(guards, 'no-browser.cmd')
        },
    hooksDir: join(root, 'hooks'),
    shimsDir: join(root, 'shims'),
    hookSource: resolve('resources/git-hooks/molylab-hook'),
    codexRulesSource: resolve('resources/codex/molylab.rules'),
    codexRulesFile: join(guards, 'codex.rules'),
    codexWrapperFile: join(guards, onMac ? 'codex' : 'codex.cmd'),
    policy: guardPolicy()
  }
}

/**
 * Starts a launcher as a terminal would: macOS runs the file; Windows runs a .cmd through cmd.exe, as
 * PowerShell and cmd reach it (plain arguments only), and an sh twin through Git Bash, which hands
 * arguments over intact.
 */
export async function runShim(
  file: string,
  args: string[],
  options: { env: NodeJS.ProcessEnv; cwd?: string }
): Promise<{ stdout: string; stderr: string }> {
  if (onMac) return exec(file, args, options)
  if (file.toLowerCase().endsWith('.cmd'))
    return exec('cmd.exe', ['/d', '/c', file, ...args], options)
  return exec(await shell(), ['-c', '"$0" "$@"', file, ...args], options)
}

/** The variables that name the real Codex to the Codex wrapper, as the adapter sets them. */
export function codexExecutableEnv(cli: CliCommand): Record<string, string> {
  return {
    MOLY_CODEX_EXECUTABLE: cli.command,
    ...(cli.args.length > 0 ? { MOLY_CODEX_EXECUTABLE_ARGS: JSON.stringify(cli.args) } : {})
  }
}
