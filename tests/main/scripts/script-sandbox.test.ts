import { afterEach, describe, expect, inject, it, vi } from 'vitest'
import {
  runSandboxedScript,
  SCRIPT_WALL_MS,
  type SandboxCall,
  type ScriptRun
} from '../../../src/main/scripts/script-sandbox'

const run = (snippet: string, call: SandboxCall, extra: Partial<ScriptRun> = {}): ScriptRun => ({
  workerPath: inject('scriptWorker'),
  snippet,
  call,
  ...extra
})

const nextTurn = (): Promise<void> => new Promise((resolve) => setImmediate(resolve))

// A command the test can see arrive, which never answers.
function hanging(): { call: SandboxCall; arrived: Promise<AbortSignal> } {
  let arrive: (signal: AbortSignal) => void = () => {}
  const arrived = new Promise<AbortSignal>((resolve) => (arrive = resolve))
  const call: SandboxCall = (_command, _args, signal) => {
    arrive(signal)
    return new Promise(() => {})
  }
  return { call, arrived }
}

afterEach(() => {
  vi.useRealTimers()
})

describe('runSandboxedScript', () => {
  it('answers a snippet that calls five commands in one run', async () => {
    const seen: unknown[] = []
    const call: SandboxCall = async (command, args) => {
      seen.push([command, args])
      return { ok: command }
    }
    const outcome = await runSandboxedScript(
      run(
        `const out = []
         for (const name of ['a', 'b', 'c', 'd', 'e']) out.push((await moly.json(name, { n: 1 })).ok)
         return out.join('')`,
        call
      )
    )
    expect(outcome).toEqual({ ok: true, value: 'abcde' })
    expect(seen).toHaveLength(5)
  })

  it('stops an endless loop at the wall limit while the host keeps serving its own work', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    let looping: () => void = () => {}
    const started = new Promise<void>((resolve) => (looping = resolve))
    const outcome = runSandboxedScript(
      run(`await moly.json('start'); while (true) {}`, async () => looping())
    )
    let ended = false
    void outcome.then(() => (ended = true))
    await started
    // The host still takes its own turns while the worker loops.
    await nextTurn()
    await nextTurn()
    expect(ended).toBe(false)
    vi.advanceTimersByTime(SCRIPT_WALL_MS)
    expect(await outcome).toEqual({
      ok: false,
      message: 'The script ran longer than 25 s and was stopped.'
    })
  })

  it('says commands it had started may have finished when the wall limit hits', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const { call, arrived } = hanging()
    const outcome = runSandboxedScript(run(`await moly.json('slow')`, call))
    const signal = await arrived
    vi.advanceTimersByTime(SCRIPT_WALL_MS)
    expect(await outcome).toEqual({
      ok: false,
      message:
        'The script ran longer than 25 s and was stopped. Commands it had already started may have finished in Moly.'
    })
    expect(signal.aborted).toBe(true)
  })

  it('stops when the caller aborts', async () => {
    const caller = new AbortController()
    const { call, arrived } = hanging()
    const outcome = runSandboxedScript(
      run(`await moly.json('slow')`, call, { signal: caller.signal })
    )
    await arrived
    caller.abort()
    expect(await outcome).toEqual({
      ok: false,
      message:
        'The script was stopped before it finished. Commands it had already started may have finished in Moly.'
    })
  })

  it('passes a failed command to the snippet as an error', async () => {
    const outcome = await runSandboxedScript(
      run(`await moly.json('write')`, async () => {
        throw new Error('write is not allowed here')
      })
    )
    expect(outcome).toEqual({
      ok: false,
      message: 'The script failed: Error: write is not allowed here'
    })
  })
})
