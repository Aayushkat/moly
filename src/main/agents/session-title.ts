import type { SessionConfigOption } from '@agentclientprotocol/sdk'
import { runFile } from '../process/spawn'
import { mkdir } from 'node:fs/promises'
import type { AgentKind, TurnOrigin } from '../../shared/types'
import type { Platform } from '../../shared/platform'
import { HOME_ENV_NAMES } from '../env/home-env'
import { codexAuthStoreArgs } from '../codex/auth-store'
import { choicesOf, selectByCategory } from '../../shared/config-options'
import { t, tEnglish } from '../../renderer/src/strings/t'
import { paths } from '../paths'
import { requireCli } from './adapters'
import { cliArgv } from './cli-command'
import { splitLines } from '../../shared/lines'

const TITLE_TIMEOUT_MS = 30_000
const TITLE_MAX_WORDS = 5
const TITLE_MAX_CHARS = 60
const PROMPT_MAX_CHARS = 2000

// Claude's CLI takes the haiku alias; Codex and Grok models are matched in the session's own list.
const SMALL_MODEL: Record<Exclude<AgentKind, 'claude'>, RegExp> = {
  codex: /mini|nano|luna/i,
  grok: /mini|fast/i
}

// The operator's first message, or the one Moly starts a session with, names it; a continuation,
// handover or message from another session does not.
export function namesSession(origin: TurnOrigin): boolean {
  return origin === 'user' || origin === 'spawn'
}

export function titleModel(agent: AgentKind, options: SessionConfigOption[]): string | null {
  const option = selectByCategory(options, 'model')
  return smallModel(agent, option ? choicesOf(option) : [])
}

export function smallModel(
  agent: AgentKind,
  choices: { value: string; name: string }[]
): string | null {
  if (agent === 'claude') return 'haiku'
  return (
    choices.find(({ value, name }) => SMALL_MODEL[agent].test(`${value} ${name}`))?.value ?? null
  )
}

export function titlePrompt(message: string): string {
  return tEnglish('prompts.sessionTitle', { message: message.slice(0, PROMPT_MAX_CHARS) })
}

// No MCP servers, hooks or saved session, in an empty folder of Moly Lab's own; Claude gets no tools
// and Codex only its read-only sandbox.
export function modelArgs(
  agent: AgentKind,
  model: string | null,
  prompt: string,
  platform: Platform
): string[] {
  const modelArgs = model === null ? [] : ['--model', model]
  switch (agent) {
    case 'claude':
      return [
        '--print',
        ...modelArgs,
        '--no-session-persistence',
        '--strict-mcp-config',
        '--disable-slash-commands',
        '--settings',
        '{"disableAllHooks":true}',
        '--tools',
        '',
        '--',
        prompt
      ]
    case 'codex':
      return [
        'exec',
        ...modelArgs,
        '--ephemeral',
        '--skip-git-repo-check',
        '--ignore-user-config',
        '--ignore-rules',
        '-c',
        'features.shell_tool=false',
        '-c',
        'features.unified_exec=false',
        '-c',
        'web_search="disabled"',
        ...codexAuthStoreArgs(platform),
        '--sandbox',
        'read-only',
        '--color',
        'never',
        '--',
        prompt
      ]
    case 'grok':
      return [
        ...modelArgs,
        '--max-turns',
        '1',
        '--no-subagents',
        '--disable-web-search',
        '--single',
        prompt
      ]
  }
}

export function cleanTitle(output: string): string | null {
  const line = splitLines(output)
    .map((part) => part.trim())
    .findLast(Boolean)
  if (!line) return null
  const words = line
    .replace(/^(title:\s*)/i, '')
    .replace(/^["'“”«»`*_#\s]+|["'“”«»`*_.!?:;,\s]+$/gu, '')
    .split(/\s+/)
    .filter(Boolean)
  return words.length > 0 && words.length <= TITLE_MAX_WORDS * 2
    ? clip(words.slice(0, TITLE_MAX_WORDS))
    : null
}

export function fallbackTitle(message: string): string | null {
  const words = message.trim().split(/\s+/).filter(Boolean)
  return words.length > 0 ? clip(words.slice(0, TITLE_MAX_WORDS)) : null
}

// Cut at a word boundary; a single overlong word is cut where it ends the limit.
function clip(words: string[]): string {
  let title = ''
  for (const word of words) {
    const next = title ? `${title} ${word}` : word
    if (next.length > TITLE_MAX_CHARS) return title || word.slice(0, TITLE_MAX_CHARS)
    title = next
  }
  return title
}

// Only what a sign-in needs: the session's home and account folder, never its git identity, tokens or
// MCP secrets.
const TITLE_ENV = [
  'PATH',
  'LANG',
  'LC_ALL',
  'DISABLE_AUTOUPDATER',
  'CLAUDE_CONFIG_DIR',
  'CODEX_HOME',
  'GROK_HOME'
]
const MAC_USER_ENV = ['USER', 'LOGNAME', 'SHELL']

export function modelEnv(launchEnv: NodeJS.ProcessEnv, platform: Platform): NodeJS.ProcessEnv {
  const names = [
    ...TITLE_ENV,
    ...HOME_ENV_NAMES[platform],
    ...(platform === 'mac' ? MAC_USER_ENV : [])
  ]
  return Object.fromEntries(
    names.flatMap((name) => (name in launchEnv ? [[name, launchEnv[name]]] : []))
  )
}

export type ModelRunner = (
  agent: AgentKind,
  args: string[],
  o: { env: NodeJS.ProcessEnv; signal: AbortSignal }
) => Promise<string>

// Runs in a folder of Moly Lab's own, outside the task, so no project instructions load.
export const runModelCommand: ModelRunner = async (agent, args, { env, signal }) => {
  // Tests run a fake agent and must never reach a real CLI.
  if (process.env['MOLY_AGENT_COMMAND']) throw new Error(t('errors.notFoundOnPath', { bin: agent }))
  const cli = await requireCli(agent, env.PATH ?? '')
  const cwd = paths.probeCwd()
  await mkdir(cwd, { recursive: true })
  const { stdout } = await runFile(...cliArgv(cli, args), {
    env,
    cwd,
    signal,
    timeout: TITLE_TIMEOUT_MS
  })
  return stdout
}
