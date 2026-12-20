import { t } from '../../renderer/src/strings/t'
import type { Platform } from '../../shared/platform'
import { isRecord } from '../../shared/record'
import type { UpdatableAgent } from '../../shared/types'
import { lastLine } from './cli-installers'

/** How a CLI got onto the machine, read from where it lives; Moly never moves it to another channel. */
export type CliChannel =
  | { kind: 'npm'; prefix: string }
  | { kind: 'brew'; name: string; cask: boolean }
  | { kind: 'native' }
  | { kind: 'unknown' }

/** A command to run: `npm`, `brew`, or the agent's own CLI. Arguments are fixed, never shell text. */
export interface ChannelCommand {
  tool: 'npm' | 'brew' | 'cli'
  args: string[]
}

const NPM_PACKAGES: Readonly<Record<UpdatableAgent, string>> = {
  claude: '@anthropic-ai/claude-code',
  codex: '@openai/codex'
}

const BREW_FOLDER = /\/(Cellar|Caskroom)\/([^/]+)\//
// What a formula or cask name may be; it goes into argv, so nothing else gets through.
const BREW_NAME = /^[a-z0-9][a-z0-9@+._-]*$/
const CLAUDE_VERSIONS_FOLDER = /(?:^|[\\/])claude[\\/]versions[\\/]/i
const CLAUDE_WINDOWS_INSTALL = /[\\/]\.local[\\/]bin[\\/]claude\.exe$/i
const STRICT_VERSION = /^\d+\.\d+\.\d+$/
// A package inside another package's node_modules (pnpm's store included) is not a global install.
const NESTED_MODULES = /(?:^|[\\/])node_modules(?:[\\/]|$)/i
// npm's pointer to its log: one line from npm 10.8, two (the path on the next) before that.
const NPM_LOG_LINE = /A complete log of this run|_logs[\\/].*debug.*\.log$/

/**
 * The channel of the CLI found at `found`, whose links resolve to `real`. Either path may show it.
 * Homebrew is checked first: a formula can carry its own node_modules.
 */
export function detectChannel(
  agent: UpdatableAgent,
  found: string,
  real: string,
  platform: Platform
): CliChannel {
  for (const path of [real, found]) {
    const channel = platform === 'mac' ? brewChannel(path) : null
    if (channel !== null) return channel
  }
  for (const path of [real, found]) {
    const prefix = npmPrefix(NPM_PACKAGES[agent], path, platform)
    if (prefix !== null) return { kind: 'npm', prefix }
  }
  if (agent === 'claude' && [real, found].some((path) => isNativeClaude(path, platform))) {
    return { kind: 'native' }
  }
  return { kind: 'unknown' }
}

function brewChannel(path: string): CliChannel | null {
  const match = BREW_FOLDER.exec(path)
  const name = match?.[2]
  if (name === undefined || !BREW_NAME.test(name)) return null
  return { kind: 'brew', name, cask: match?.[1] === 'Caskroom' }
}

// Windows keeps npm's global packages under <prefix>\node_modules like any project, so only npm's own
// `npm` prefix folder counts there; another folder is left to the person.
function npmPrefix(pkg: string, path: string, platform: Platform): string | null {
  const folder = pkg.replace('/', '[\\\\/]')
  const pattern =
    platform === 'mac'
      ? new RegExp(`^(/.+?)/lib/node_modules/${pkg}/`)
      : new RegExp(
          `^([A-Za-z]:[\\\\/].*?[\\\\/]npm)[\\\\/]node_modules[\\\\/]${folder}[\\\\/]`,
          'i'
        )
  const prefix = pattern.exec(path)?.[1] ?? null
  return prefix !== null && NESTED_MODULES.test(prefix) ? null : prefix
}

function isNativeClaude(path: string, platform: Platform): boolean {
  return (
    CLAUDE_VERSIONS_FOLDER.test(path) ||
    (platform === 'windows' && CLAUDE_WINDOWS_INSTALL.test(path))
  )
}

/** Asks the channel for the newest version; null when only the update itself can tell. */
export function latestVersionCommand(
  agent: UpdatableAgent,
  channel: CliChannel
): ChannelCommand | null {
  if (channel.kind === 'npm') return { tool: 'npm', args: ['view', NPM_PACKAGES[agent], 'version'] }
  if (channel.kind === 'brew') {
    return { tool: 'brew', args: ['info', '--json=v2', ...caskFlag(channel), channel.name] }
  }
  return null
}

/** Updates in place through the same channel; null when the channel has no updater Moly can run. */
export function updateCommand(agent: UpdatableAgent, channel: CliChannel): ChannelCommand | null {
  if (channel.kind === 'npm') {
    return {
      tool: 'npm',
      args: ['install', '-g', '--prefix', channel.prefix, `${NPM_PACKAGES[agent]}@latest`]
    }
  }
  if (channel.kind === 'brew') {
    return { tool: 'brew', args: ['upgrade', ...caskFlag(channel), channel.name] }
  }
  return channel.kind === 'native' ? { tool: 'cli', args: ['update'] } : null
}

function caskFlag(channel: { cask: boolean }): string[] {
  return channel.cask ? ['--cask'] : []
}

/** `x.y.z` and nothing else; text from npm or brew is compared only after it matches. */
export function parseVersion(text: string): string | null {
  const version = text.trim()
  return STRICT_VERSION.test(version) ? version : null
}

export function parseBrewVersion(stdout: string, cask: boolean): string | null {
  try {
    const info: unknown = JSON.parse(stdout)
    const entry = firstEntry(info, cask ? 'casks' : 'formulae')
    const versions = entry?.['versions']
    const version = cask ? entry?.['version'] : isRecord(versions) ? versions['stable'] : undefined
    return typeof version === 'string' ? parseVersion(version) : null
  } catch {
    return null
  }
}

function firstEntry(info: unknown, key: string): Record<string, unknown> | null {
  const list = isRecord(info) ? info[key] : undefined
  return Array.isArray(list) && isRecord(list[0]) ? list[0] : null
}

// npm names the unwritable folder on its `path` line, and again in the error quoted after the syscall.
const NPM_PATH_LINE = /^npm (?:error|ERR!) path (.+)$/m
const NPM_DENIED_PATH = /(?:EACCES|EPERM): [\w ]+, \w+ '([^']+)'/

// EPERM also means a file is in use (unlink, rename), which a permissions fix would not cure.
const NPM_SYSCALL = /(?:npm (?:error|ERR!) syscall |(?:EACCES|EPERM): [\w ]+, )(\w+)/
const DENIED_SYSCALLS = ['mkdir', 'open', 'access']

function isDeniedWrite(stderr: string): boolean {
  if (/\bEACCES\b/.test(stderr)) return true
  const syscall = NPM_SYSCALL.exec(stderr)?.[1]
  return /\bEPERM\b/.test(stderr) && syscall !== undefined && DENIED_SYSCALLS.includes(syscall)
}

/** One plain line for why an update failed, from the exit code and what the command wrote to stderr. */
export function updateFailureReason(channel: CliChannel, exitCode: number, stderr: string): string {
  if (channel.kind === 'npm' && isDeniedWrite(stderr)) {
    const folder =
      NPM_PATH_LINE.exec(stderr)?.[1]?.trim() ?? NPM_DENIED_PATH.exec(stderr)?.[1] ?? channel.prefix
    return t('cliUpdate.npmPermission', { folder })
  }
  return lastLine(stderr, NPM_LOG_LINE) ?? t('cliUpdate.exitCode', { code: exitCode })
}
