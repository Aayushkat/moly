import { Worker } from 'node:worker_threads'
import { tEnglish } from '../../renderer/src/strings/english'
import { messageOf } from '../../shared/errors'
import type { ScriptOutcome } from './script-engine'

// The worker and the host speak only these messages.
export type WorkerMessage =
  | { type: 'call'; id: number; command: string; args: unknown }
  | { type: 'done'; outcome: ScriptOutcome }

// Command values cross as JSON text, so a reply can always be posted.
export type HostMessage = { type: 'reply'; id: number } & (
  { ok: true; json: string } | { ok: false; message: string }
)

export type SandboxCall = (command: string, args: unknown, signal: AbortSignal) => Promise<unknown>

export interface ScriptRun {
  /** The built `script-worker.js`. */
  workerPath: string
  snippet: string
  call: SandboxCall
  signal?: AbortSignal
}

// Below the shortest time an agent waits on one tool call (50 s for Codex and Grok), so the agent
// always gets the script's result rather than its own timeout.
export const SCRIPT_WALL_MS = 25_000

/**
 * Runs a snippet in a fresh worker thread and serves its `moly.json` calls through `call`. The
 * worker is terminated once the snippet ends, at the wall limit or when `signal` aborts; commands
 * still running then are told through their own signal but may finish anyway.
 */
export function runSandboxedScript(
  run: ScriptRun,
  wallMs: number = SCRIPT_WALL_MS
): Promise<ScriptOutcome> {
  return new Promise((resolve) => {
    const commands = new AbortController()
    let running = 0
    // A heap cap turns a worker that runs out of memory into its own 'error', not the app's crash.
    const worker = new Worker(run.workerPath, {
      workerData: run.snippet,
      env: {},
      resourceLimits: { maxOldGenerationSizeMb: 256 }
    })

    const finish = (outcome: ScriptOutcome): void => {
      clearTimeout(wall)
      run.signal?.removeEventListener('abort', onAbort)
      worker.removeAllListeners()
      worker.on('error', () => {})
      void worker.terminate()
      const unfinished = running > 0
      commands.abort()
      resolve(
        !outcome.ok && unfinished
          ? { ok: false, message: `${outcome.message} ${tEnglish('comms.script.startedCommands')}` }
          : outcome
      )
    }
    const stop = (message: string): void => finish({ ok: false, message })
    const onAbort = (): void => stop(tEnglish('comms.script.stopped'))

    const wall = setTimeout(
      () => stop(tEnglish('comms.script.wallLimit', { seconds: wallMs / 1000 })),
      wallMs
    )
    if (run.signal?.aborted) return onAbort()
    run.signal?.addEventListener('abort', onAbort, { once: true })

    worker.on('message', (message: WorkerMessage) => {
      if (message.type === 'done') return finish(message.outcome)
      running += 1
      void Promise.resolve()
        .then(() => run.call(message.command, message.args, commands.signal))
        .then((value) => JSON.stringify(value) ?? 'null')
        .then(
          (json): HostMessage => ({ type: 'reply', id: message.id, ok: true, json }),
          (error: unknown): HostMessage => ({
            type: 'reply',
            id: message.id,
            ok: false,
            message: messageOf(error)
          })
        )
        .then((reply) => {
          running -= 1
          if (!commands.signal.aborted) worker.postMessage(reply)
        })
    })
    worker.on('error', (error) =>
      stop(tEnglish('comms.script.sandboxFailed', { error: messageOf(error) }))
    )
    worker.on('exit', (code) => stop(tEnglish('comms.script.sandboxExited', { code })))
  })
}
