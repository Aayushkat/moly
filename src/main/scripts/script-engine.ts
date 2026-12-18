import variant from '@jitl/quickjs-wasmfile-release-sync'
import {
  newQuickJSWASMModuleFromVariant,
  type QuickJSDeferredPromise,
  type QuickJSHandle
} from 'quickjs-emscripten-core'
import { tEnglish } from '../../renderer/src/strings/english'
import { messageOf } from '../../shared/errors'

export type ScriptOutcome = { ok: true; value: unknown } | { ok: false; message: string }

export type CommandCall = (command: string, args: unknown) => Promise<unknown>

export interface ScriptLimits {
  cpuMs: number
  memoryBytes: number
  commandsInFlight: number
}

// CPU time is wall time spent inside QuickJS, so a busy machine reaches the cap sooner.
export const SCRIPT_LIMITS: ScriptLimits = {
  cpuMs: 3_000,
  memoryBytes: 64 * 1024 * 1024,
  commandsInFlight: 4
}

const STACK_BYTES = 1024 * 1024

// `moly` is the snippet's only way out of the box. Values cross as JSON text, so no host object
// ever enters the VM.
const BRIDGE = `(call) => {
  globalThis.moly = Object.freeze({
    json: async (command, args) =>
      JSON.parse(await call(String(command), JSON.stringify(args === undefined ? {} : args)))
  })
}`

// The newline before `}` keeps a trailing line comment in the snippet from swallowing it.
function wrapped(snippet: string): string {
  return `(async () => {\n${snippet}\n})().then((value) => JSON.stringify(value) ?? 'null')`
}

interface QueuedCall {
  deferred: QuickJSDeferredPromise
  command: string
  argsJson: string
}

/**
 * Runs `snippet` as the body of an async function in a fresh QuickJS runtime. The snippet reaches
 * the host only through `moly.json(command, args)`; its return value, as JSON, is the outcome.
 * CPU time counts only while QuickJS runs, never while the snippet waits on commands.
 */
export async function runScript(
  snippet: string,
  call: CommandCall,
  limits: ScriptLimits = SCRIPT_LIMITS,
  now: () => number = () => performance.now()
): Promise<ScriptOutcome> {
  const quickjs = await newQuickJSWASMModuleFromVariant(variant)
  const runtime = quickjs.newRuntime()
  runtime.setMemoryLimit(limits.memoryBytes)
  runtime.setMaxStackSize(STACK_BYTES)
  const context = runtime.newContext()

  let cpuSpent = 0
  let sliceStart = 0
  let cpuExceeded = false
  runtime.setInterruptHandler(() => {
    cpuExceeded ||= cpuSpent + now() - sliceStart > limits.cpuMs
    return cpuExceeded
  })
  const inVm = <T>(run: () => T): T => {
    sliceStart = now()
    try {
      return run()
    } finally {
      cpuSpent += now() - sliceStart
    }
  }

  const open = new Set<QuickJSDeferredPromise>()
  const waiting: QueuedCall[] = []
  const settled: Array<{
    deferred: QuickJSDeferredPromise
    result: { ok: true; json: string } | { ok: false; message: string }
  }> = []
  let running = 0
  let wake: (() => void) | undefined

  const start = ({ deferred, command, argsJson }: QueuedCall): void => {
    running += 1
    void Promise.resolve()
      .then(() => call(command, JSON.parse(argsJson)))
      .then(
        (value) => ({ ok: true as const, json: JSON.stringify(value) ?? 'null' }),
        (error: unknown) => ({ ok: false as const, message: messageOf(error) })
      )
      .then((result) => {
        running -= 1
        settled.push({ deferred, result })
        const next = waiting.shift()
        if (next) start(next)
        wake?.()
      })
  }

  const failure = (error: QuickJSHandle): ScriptOutcome => {
    const thrown: unknown = error.consume((handle) => context.dump(handle))
    if (cpuExceeded) {
      return {
        ok: false,
        message: tEnglish('comms.script.cpuLimit', { seconds: limits.cpuMs / 1000 })
      }
    }
    if (errorText(thrown) === 'InternalError: out of memory') {
      return {
        ok: false,
        message: tEnglish('comms.script.memoryLimit', {
          megabytes: Math.round(limits.memoryBytes / (1024 * 1024))
        })
      }
    }
    return { ok: false, message: tEnglish('comms.script.failed', { error: errorText(thrown) }) }
  }

  const bridgeCall = context.newFunction('call', (commandHandle, argsHandle) => {
    const deferred = context.newPromise()
    open.add(deferred)
    const queued = {
      deferred,
      command: context.getString(commandHandle),
      argsJson: context.getString(argsHandle)
    }
    if (running < limits.commandsInFlight) start(queued)
    else waiting.push(queued)
    return deferred.handle
  })

  let result: QuickJSHandle | undefined
  try {
    const bridge = inVm(() => context.evalCode(BRIDGE))
    if (bridge.error) return failure(bridge.error)
    const installed = inVm(() => context.callFunction(bridge.value, context.undefined, bridgeCall))
    bridge.value.dispose()
    if (installed.error) return failure(installed.error)
    installed.value.dispose()

    const evaluated = inVm(() => context.evalCode(wrapped(snippet), 'script.js'))
    if (evaluated.error) return failure(evaluated.error)
    result = evaluated.value

    for (;;) {
      for (const { deferred, result: reply } of settled.splice(0)) {
        const handle = reply.ok ? context.newString(reply.json) : context.newError(reply.message)
        inVm(() => (reply.ok ? deferred.resolve(handle) : deferred.reject(handle)))
        handle.dispose()
        deferred.dispose()
        open.delete(deferred)
      }
      const jobs = inVm(() => runtime.executePendingJobs())
      if (jobs.error) return failure(jobs.error)
      const state = context.getPromiseState(result)
      if (state.type === 'fulfilled') {
        const json = state.value.consume((value) => context.getString(value))
        return { ok: true, value: JSON.parse(json) }
      }
      if (state.type === 'rejected') return failure(state.error)
      if (settled.length > 0) continue
      if (running === 0) return { ok: false, message: tEnglish('comms.script.neverSettles') }
      await new Promise<void>((resolve) => (wake = resolve))
      wake = undefined
    }
  } finally {
    // Commands the snippet left queued never start once it is over.
    waiting.length = 0
    for (const deferred of open) deferred.dispose()
    result?.dispose()
    bridgeCall.dispose()
    context.dispose()
    runtime.dispose()
  }
}

function errorText(thrown: unknown): string {
  if (typeof thrown === 'object' && thrown !== null && 'message' in thrown) {
    const name = 'name' in thrown && typeof thrown.name === 'string' ? `${thrown.name}: ` : ''
    return `${name}${String(thrown.message)}`
  }
  return typeof thrown === 'string' ? thrown : JSON.stringify(thrown)
}
