import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { claudeStatus, codexStatus, grokStatus } from '../src/main/accounts/cli'
import { findCliOnPath } from '../src/main/agents/adapters'
import { resolveShellPath } from '../src/main/agents/shell-path'
import { paths } from '../src/main/paths'
import { platform } from '../src/main/platform'
import { SELF_CHECKS } from '../src/main/selfcheck/checks'
import { runSelfCheck } from '../src/main/selfcheck/run'
import { defaultState, parseState } from '../src/main/store'
import { messageOf } from '../src/shared/errors'
import {
  DEFAULT_LOGIN_VENDORS,
  defaultLimitId,
  type AccountHealth,
  type AgentKind,
  type AppState
} from '../src/shared/types'

vi.mock('electron', async () => {
  const { userDataFolder } = await import('../src/main/user-data-folder')
  const { productName } = await import('../package.json')
  const { folder } = userDataFolder({
    env: process.env,
    appData: join(homedir(), 'Library', 'Application Support'),
    appName: productName,
    packaged: true,
    exists: existsSync
  })
  return { app: { isPackaged: true, getPath: () => folder } }
})

const SELF_CHECK_TIMEOUT_MS = 15 * 60_000

// Read-only: only the app's own run writes cliVerified, so state.json keeps one writer.
function readState(): AppState {
  const file = paths.stateFile()
  if (!existsSync(file)) return defaultState()
  // The tests' build stamp is older than any app's, and a newer build's file is refused.
  const contents = { ...JSON.parse(readFileSync(file, 'utf8')), writtenBy: undefined }
  const state = parseState(JSON.stringify(contents))
  if (!state) throw new Error(`${file} cannot be read by this version`)
  return state
}

async function isSignedIn(
  kind: AgentKind,
  configDir: string | null,
  pathValue: string
): Promise<boolean> {
  if (kind === 'grok') return configDir !== null && (await grokStatus(configDir)).loggedIn
  const cli = await findCliOnPath(kind, pathValue)
  if (!cli) throw new Error(`${kind} is not installed`)
  const env = { ...process.env, PATH: pathValue }
  const { loggedIn } =
    kind === 'claude'
      ? await claudeStatus(cli, configDir, env)
      : await codexStatus(cli, configDir, platform, env)
  return loggedIn
}

async function healthOf(
  kind: AgentKind,
  id: string,
  configDir: string | null,
  pathValue: string
): Promise<AccountHealth> {
  const entry = { kind, id, detail: null, checkedAt: new Date().toISOString() }
  // A status command would create the missing folder.
  if (configDir !== null && !existsSync(configDir)) return { ...entry, state: 'folder-missing' }
  try {
    const signedIn = await isSignedIn(kind, configDir, pathValue)
    return { ...entry, state: signedIn ? 'ok' : 'signed-out' }
  } catch (error) {
    return { ...entry, state: 'unknown', detail: messageOf(error) }
  }
}

function readHealth({ aiAccounts }: AppState, pathValue: string): Promise<AccountHealth[]> {
  return Promise.all([
    ...DEFAULT_LOGIN_VENDORS.map((kind) => healthOf(kind, defaultLimitId(kind), null, pathValue)),
    ...aiAccounts.map(({ vendor, id, configDir }) => healthOf(vendor, id, configDir, pathValue))
  ])
}

describe.skipIf(!process.env['MOLY_SELFCHECK'])('self-check', () => {
  it(
    'passes every check on the installed CLIs',
    async () => {
      const pathValue = await resolveShellPath()
      const { results } = await runSelfCheck({
        pathValue,
        nodeRunner: process.execPath,
        state: readState,
        health: () => readHealth(readState(), pathValue),
        // Only the running app knows the limits; an account at its limit fails here.
        limits: { snapshot: () => null, exhaustedUntil: () => null },
        // The moly command answers only through a running app's tool server.
        checks: SELF_CHECKS.filter(({ id }) => !id.startsWith('moly-answers-'))
      })
      for (const { id, state, detail } of results) {
        process.stdout.write(`${state.toUpperCase()} ${id}: ${detail}\n`)
      }
      expect(results.filter(({ state }) => state === 'failed')).toEqual([])
    },
    SELF_CHECK_TIMEOUT_MS
  )
})
