import { spawnProcess } from '../process/spawn'
import { t } from '../../renderer/src/strings/t'
import { normaliseEnvNames } from '../env/env-names'
import { mergeWindowsPath } from '../env/windows-path'
import { readRegistryEnvironment, runReg, type RunReg } from '../env/windows-registry'
import { platform } from '../platform'
import { stopProcessTree } from '../process/stop-tree'

const SHELL_TIMEOUT_MS = 5000
const MAX_OUTPUT_LENGTH = 4 * 1024 * 1024
const MARKER = '__MOLY_SHELL_ENV__'
// Set in the login shell's env; a Moly Lab started from inside that shell must not spawn another.
const RESOLVING_FLAG = 'MOLY_RESOLVING_SHELL_ENV'

const WINDOWS_ENV_TTL_MS = 30_000

const resolved = new Map<string, Promise<NodeJS.ProcessEnv>>()

/** macOS: the login shell's env. Windows: Moly's own env with PATH fresh from the registry; no shell. */
export async function resolveShellEnv(
  shell = process.env['SHELL'] || '/bin/zsh'
): Promise<NodeJS.ProcessEnv> {
  if (platform === 'windows') return windowsEnv.resolve()
  let env = resolved.get(shell)
  if (!env) {
    env = readShellEnv(shell).catch((error: unknown) => {
      resolved.delete(shell)
      console.warn(`Login shell env unavailable, using the app's own: ${String(error)}`)
      return { ...process.env }
    })
    resolved.set(shell, env)
  }
  return { ...(await env) }
}

export async function resolveShellPath(shell?: string): Promise<string> {
  return (await resolveShellEnv(shell))['PATH'] ?? process.env['PATH'] ?? ''
}

/** PATH read now (Windows: from the registry; macOS: from a new login shell) and kept for the next callers. */
export async function refreshShellPath(
  shell = process.env['SHELL'] || '/bin/zsh'
): Promise<string> {
  if (platform === 'windows')
    return (await windowsEnv.refresh())['PATH'] ?? process.env['PATH'] ?? ''
  resolved.delete(shell)
  return resolveShellPath(shell)
}

export interface WindowsEnvDeps {
  run: RunReg
  processEnv: NodeJS.ProcessEnv
}

export interface WindowsEnvResolver {
  resolve: () => Promise<NodeJS.ProcessEnv>
  refresh: () => Promise<NodeJS.ProcessEnv>
}

/**
 * Only PATH is refreshed, so a CLI installed after login is found without signing out; every other variable
 * keeps the value Moly started with. Reads are shared by concurrent callers and kept for 30 s; when neither
 * registry key could be read the result carries the inherited PATH and the next call reads again. refresh
 * starts a new read at once; a caller already awaiting the previous read still gets that read whole.
 */
export function windowsEnvResolver(deps: WindowsEnvDeps): WindowsEnvResolver {
  let cached: { at: number; env: Promise<NodeJS.ProcessEnv> } | null = null
  const read = (): Promise<NodeJS.ProcessEnv> => {
    const entry = {
      at: Date.now(),
      env: readWindowsEnv(deps).then(({ env, fresh }) => {
        if (!fresh && cached === entry) cached = null
        return env
      })
    }
    cached = entry
    return entry.env
  }
  const copy = async (env: Promise<NodeJS.ProcessEnv>): Promise<NodeJS.ProcessEnv> => ({
    ...(await env)
  })
  return {
    resolve: () =>
      copy(cached === null || Date.now() - cached.at >= WINDOWS_ENV_TTL_MS ? read() : cached.env),
    refresh: () => copy(read())
  }
}

const windowsEnv = windowsEnvResolver({ run: runReg, processEnv: process.env })

async function readWindowsEnv(
  deps: WindowsEnvDeps
): Promise<{ env: NodeJS.ProcessEnv; fresh: boolean }> {
  const env = normaliseEnvNames(deps.processEnv, 'windows')
  const resolving = env[RESOLVING_FLAG]
  delete env[RESOLVING_FLAG]
  if (resolving) return { env, fresh: true }
  const registry = await readRegistryEnvironment(deps.run)
  env.PATH = mergeWindowsPath({ ...registry, inherited: env.PATH ?? '', env })
  return { env, fresh: registry.machine !== null || registry.user !== null }
}

async function readShellEnv(shell: string): Promise<NodeJS.ProcessEnv> {
  const env = process.env[RESOLVING_FLAG]
    ? { ...process.env }
    : parseEnv(
        await runLoginShell(shell, '/usr/bin/env -0', { ...process.env, [RESOLVING_FLAG]: '1' })
      )
  delete env[RESOLVING_FLAG]
  return env
}

// Interactive login shells print rc-file noise around our output and can hang, so the output is
// read between markers and the shell runs detached (no controlling terminal to grab) with a
// deadline. Reading stops at the closing marker because a daemon an rc file starts can hold stdout
// open long after the shell is done; the shell's group is terminated however the read ends.
export function runLoginShell(
  shell: string,
  command: string,
  env: NodeJS.ProcessEnv
): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawnProcess(shell, ['-ilc', `printf ${MARKER}; ${command}; printf ${MARKER}`], {
      detached: true,
      stdio: ['ignore', 'pipe', 'ignore'],
      env
    })
    let output = ''
    const onData = (chunk: string): void => {
      output += chunk
      const open = output.indexOf(MARKER)
      const close = open < 0 ? -1 : output.indexOf(MARKER, open + MARKER.length)
      if (close >= 0) settle(output.slice(open + MARKER.length, close))
      else if (output.length > MAX_OUTPUT_LENGTH) {
        settle(new Error(t('loginShell.tooMuchOutput', { shell, limit: MAX_OUTPUT_LENGTH })))
      }
    }
    const onClose = (): void => settle(new Error(t('loginShell.exitedEarly', { shell })))
    const settle = (result: string | Error): void => {
      clearTimeout(deadline)
      child.stdout.off('data', onData).destroy()
      child.off('error', settle).off('close', onClose)
      if (typeof result === 'string') resolve(result)
      else reject(result)
      void stopProcessTree(child).catch((error: unknown) =>
        console.error('Stopping the login shell failed', error)
      )
    }
    const deadline = setTimeout(() => {
      settle(new Error(t('loginShell.timedOut', { shell, seconds: SHELL_TIMEOUT_MS / 1000 })))
    }, SHELL_TIMEOUT_MS)
    child.stdout.setEncoding('utf8').on('data', onData)
    child.once('error', settle)
    child.once('close', onClose)
  })
}

function parseEnv(envOutput: string): NodeJS.ProcessEnv {
  const pairs = envOutput.split('\0').filter((pair) => pair.includes('='))
  return Object.fromEntries(
    pairs.map((pair) => [pair.slice(0, pair.indexOf('=')), pair.slice(pair.indexOf('=') + 1)])
  )
}
