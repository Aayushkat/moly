import { spawnProcess } from '../process/spawn'
import { mkdir } from 'node:fs/promises'
import { createInterface } from 'node:readline'
import { t } from '../../renderer/src/strings/t'
import { stopProcessTree } from '../process/stop-tree'
import { cliArgv, type CliCommand } from '../agents/cli-command'
import { hasCode } from '../errno'
import { cleanAmbientEnv } from '../env-hygiene'
import { UsageReadError } from '../limits/usage'
import { isRecord } from '../../shared/record'
import type { Platform } from '../../shared/platform'
import { platform } from '../platform'
import { codexAuthStoreArgs } from './auth-store'

const INIT_TIMEOUT_MS = 30_000
const REQUEST_TIMEOUT_MS = 10_000

export class AppServerReplyError extends Error {
  constructor(readonly serverMessage: string) {
    super(t('errors.usage.error'))
  }
}

export function codexProbeArgs(platform: Platform): string[] {
  return [
    ...codexAuthStoreArgs(platform),
    '-c',
    'approval_policy=never',
    '-c',
    'features.plugins=false',
    '-s',
    'read-only',
    '-a',
    'never',
    'app-server'
  ]
}

export interface AppServerRpc {
  request<T>(method: string, params?: unknown, timeoutMs?: number): Promise<T>
  close(): Promise<void>
}

export async function openCodexAppServer(o: {
  codex: CliCommand
  codexHome: string | null
  cwd: string
  pathValue: string
  appVersion: string
  signal?: AbortSignal
  initTimeoutMs?: number
  env?: NodeJS.ProcessEnv
  platform?: Platform
}): Promise<AppServerRpc> {
  await mkdir(o.cwd, { recursive: true })
  o.signal?.throwIfAborted()
  const env: NodeJS.ProcessEnv = { ...cleanAmbientEnv(o.env ?? process.env), PATH: o.pathValue }
  if (o.codexHome !== null) env['CODEX_HOME'] = o.codexHome
  const child = spawnProcess(...cliArgv(o.codex, codexProbeArgs(o.platform ?? platform)), {
    cwd: o.cwd,
    env,
    detached: true,
    stdio: ['pipe', 'pipe', 'ignore']
  })
  const lines = createInterface({ input: child.stdout })
  const pending = new Map<
    number,
    {
      resolve: (value: unknown) => void
      reject: (error: Error) => void
    }
  >()
  let nextId = 0
  let stopped = false
  const fail = (error: Error): void => {
    stopped = true
    for (const call of pending.values()) {
      call.reject(error)
    }
    pending.clear()
  }
  const onError = (error: Error): void =>
    fail(new UsageReadError(hasCode(error, 'ENOENT') ? 'codexMissing' : 'error'))
  const onExit = (): void => fail(new UsageReadError('probeClosed'))
  child.on('error', onError)
  child.on('exit', onExit)
  child.stdin.on('error', onError)
  lines.on('line', (line) => {
    let message: unknown
    try {
      message = JSON.parse(line)
    } catch {
      fail(new Error(t('errors.usage.error')))
      return
    }
    if (!isRecord(message) || typeof message.id !== 'number' || 'method' in message) return
    const call = pending.get(message.id)
    if (!call) return
    pending.delete(message.id)
    if ('error' in message) {
      const error = isRecord(message.error) ? message.error.message : ''
      call.reject(new AppServerReplyError(typeof error === 'string' ? error : ''))
    } else call.resolve(message.result)
  })
  let closing: Promise<void> | undefined
  const onAbort = (): void => {
    void rpc.close().catch(() => undefined)
  }
  const rpc: AppServerRpc = {
    request<T>(method: string, params: unknown = {}, timeoutMs = REQUEST_TIMEOUT_MS): Promise<T> {
      if (stopped) return Promise.reject(new UsageReadError('probeClosed'))
      const id = ++nextId
      const reply = new Promise<T>((resolve, reject) =>
        pending.set(id, { resolve: (value) => resolve(value as T), reject })
      )
      child.stdin.write(JSON.stringify({ id, method, params }) + '\n')
      const timer = setTimeout(
        () => pending.get(id)?.reject(new UsageReadError('probeTimeout')),
        timeoutMs
      )
      return reply.finally(() => {
        clearTimeout(timer)
        pending.delete(id)
      })
    },
    close(): Promise<void> {
      if (closing) return closing
      fail(new UsageReadError('probeClosed'))
      closing = (async () => {
        try {
          await stopProcessTree(child)
        } finally {
          o.signal?.removeEventListener('abort', onAbort)
          lines.close()
          child.stdin.destroy()
          child.stdout.destroy()
          child.removeListener('error', onError)
          child.removeListener('exit', onExit)
          child.stdin.removeListener('error', onError)
        }
      })()
      return closing
    }
  }
  o.signal?.addEventListener('abort', onAbort, { once: true })
  try {
    await rpc.request(
      'initialize',
      { clientInfo: { name: 'molylab', version: o.appVersion } },
      o.initTimeoutMs ?? INIT_TIMEOUT_MS
    )
    child.stdin.write(JSON.stringify({ method: 'initialized' }) + '\n')
    return rpc
  } catch (error) {
    await rpc.close()
    throw error
  }
}
