import { win32 } from 'node:path'
import { t } from '../../renderer/src/strings/t'
import type { AgentKind } from '../../shared/types'
import type { CliCommand } from './cli-command'

interface CliInstaller {
  /** The vendor's own PowerShell installer; it must install per user and never ask for admin. */
  script: string
  /** PowerShell run before the script. */
  prelude?: string
  /** Where the installer puts the CLI, whether or not Windows has added it to Path yet. */
  folder: (home: string, localAppData: string | undefined) => string | null
}

/** The one place a vendor's moved script or install folder is changed. */
const WINDOWS_INSTALLERS: Readonly<Record<AgentKind, CliInstaller>> = {
  claude: {
    script: 'https://claude.ai/install.ps1',
    folder: (home) => win32.join(home, '.local', 'bin')
  },
  codex: {
    script: 'https://chatgpt.com/codex/install.ps1',
    // Answers "no" to every prompt (replace an older install, start Codex now) instead of waiting.
    prelude: "$env:CODEX_NON_INTERACTIVE = '1'; ",
    folder: (_home, localAppData) =>
      localAppData ? win32.join(localAppData, 'Programs', 'OpenAI', 'Codex', 'bin') : null
  },
  grok: {
    script: 'https://x.ai/cli/install.ps1',
    folder: (home) => win32.join(home, '.grok', 'bin')
  }
}

/** Every agent's install folder. `env` names are upper-case, as in FindCliDeps. */
export function installFolders(env: NodeJS.ProcessEnv, realHome: string): string[] {
  return Object.values(WINDOWS_INSTALLERS).flatMap(
    (installer) => installer.folder(realHome, env['LOCALAPPDATA']) ?? []
  )
}

// Fetching the vendor's script throws WebException in every Windows language, so this exit code names a
// machine that cannot reach the script's server where the localized text cannot. Downloads inside the
// scripts are caught by the scripts themselves, so those end with the script's own line;
// none of the three scripts exits with 2.
const NETWORK_EXIT_CODE = 2

/**
 * Windows PowerShell running `agent`'s installer. A failure ends with its message alone on the last
 * line of stderr, so installOutcome reads the reason from there instead of PowerShell's error layout.
 */
export function installerCommand(agent: AgentKind, env: NodeJS.ProcessEnv): CliCommand {
  const { script, prelude = '' } = WINDOWS_INSTALLERS[agent]
  const report = '[Console]::Error.WriteLine($_.Exception.Message)'
  const run =
    `try { irm ${script} | iex }` +
    ` catch [System.Net.WebException] { ${report}; exit ${NETWORK_EXIT_CODE} }` +
    ` catch { ${report}; exit 1 }`
  const systemRoot = env['SYSTEMROOT'] ?? 'C:\\Windows'
  return {
    command: win32.join(systemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
    args: ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', prelude + run]
  }
}

export type InstallOutcome =
  { kind: 'installed'; version: string } | { kind: 'failed'; reason: string }

/** What one installer run comes to, given its exit code, its stderr and the CLI version read after it. */
export function installOutcome(
  agent: AgentKind,
  exitCode: number,
  stderr: string,
  versionFound: string | null
): InstallOutcome {
  if (exitCode === 0) {
    return versionFound !== null
      ? { kind: 'installed', version: versionFound }
      : { kind: 'failed', reason: t('cliInstall.notFoundAfter', { agent: t(`vendor.${agent}`) }) }
  }
  if (exitCode === NETWORK_EXIT_CODE) return { kind: 'failed', reason: t('cliInstall.network') }
  return {
    kind: 'failed',
    reason: lastLine(stderr) ?? t('cliInstall.exitCode', { code: exitCode })
  }
}

export function lastLine(text: string, skip?: RegExp): string | undefined {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .findLast((line) => line !== '' && !skip?.test(line))
}
