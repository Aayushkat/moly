import { describe, expect, it } from 'vitest'
import { runScript, SCRIPT_LIMITS, type CommandCall } from '../../../src/main/scripts/script-engine'

const echo: CommandCall = async (command, args) => ({ command, args })

describe('runScript', () => {
  it('returns the snippet value after its commands answer', async () => {
    const calls: string[] = []
    const call: CommandCall = async (command, args) => {
      calls.push(command)
      return { n: (args as { n: number }).n * 2 }
    }
    const outcome = await runScript(
      `const out = []
       for (let n = 1; n <= 5; n++) out.push((await moly.json('double', { n })).n)
       return out // trailing comment`,
      call
    )
    expect(outcome).toEqual({ ok: true, value: [2, 4, 6, 8, 10] })
    expect(calls).toEqual(['double', 'double', 'double', 'double', 'double'])
  })

  it('has no way to files, the network or the host', async () => {
    const outcome = await runScript(
      `return [typeof require, typeof process, typeof fetch, typeof std, typeof os, typeof globalThis.call]`,
      echo
    )
    expect(outcome).toEqual({ ok: true, value: Array(6).fill('undefined') })
    expect(await runScript(`return await import('fs')`, echo)).toMatchObject({ ok: false })
  })

  it('returns null when the snippet returns nothing', async () => {
    expect(await runScript(`await moly.json('ping')`, echo)).toEqual({ ok: true, value: null })
  })

  it('hands a refused command to the snippet as an error it can catch', async () => {
    const outcome = await runScript(
      `try { await moly.json('write') } catch (e) { return e.message }`,
      async () => {
        throw new Error('write is not allowed here')
      }
    )
    expect(outcome).toEqual({ ok: true, value: 'write is not allowed here' })
  })

  it('reports an uncaught error and a syntax error plainly', async () => {
    expect(await runScript(`throw new TypeError('bad input')`, echo)).toEqual({
      ok: false,
      message: 'The script failed: TypeError: bad input'
    })
    expect(await runScript(`return (`, echo)).toMatchObject({
      ok: false,
      message: expect.stringContaining('The script failed: SyntaxError')
    })
  })

  it('stops an endless loop at the CPU limit', async () => {
    let clock = 0
    const outcome = await runScript(`while (true) {}`, echo, SCRIPT_LIMITS, () => (clock += 1))
    expect(outcome).toEqual({
      ok: false,
      message: 'The script used more than 3 s of processing time and was stopped.'
    })
  })

  it('does not count time spent waiting on commands as CPU time', async () => {
    let clock = 0
    const slow: CommandCall = async () => {
      clock += 60_000
      return 'late'
    }
    const outcome = await runScript(
      `return [await moly.json('a'), await moly.json('b')]`,
      slow,
      { ...SCRIPT_LIMITS, cpuMs: 1_000 },
      () => clock
    )
    expect(outcome).toEqual({ ok: true, value: ['late', 'late'] })
  })

  it('stops a snippet that eats memory', async () => {
    const outcome = await runScript(
      `const a = []; while (true) a.push('x'.repeat(1000) + a.length)`,
      echo,
      { ...SCRIPT_LIMITS, memoryBytes: 8 * 1024 * 1024 },
      () => 0
    )
    expect(outcome).toEqual({
      ok: false,
      message: 'The script used more than 8 MB of memory and was stopped.'
    })
  })

  it('keeps at most the in-flight limit of commands running', async () => {
    let started = 0
    let peak = 0
    const pending: Array<() => void> = []
    const call: CommandCall = () => {
      started += 1
      return new Promise((resolve) => pending.push(() => resolve(1)))
    }
    const done = runScript(
      `const all = await Promise.all(Array.from({ length: 10 }, (_, i) => moly.json('c', { i })))
       return all.length`,
      call
    )
    while (started < 10 || pending.length > 0) {
      await new Promise((resolve) => setImmediate(resolve))
      peak = Math.max(peak, pending.length)
      pending.splice(0).forEach((release) => release())
    }
    expect(await done).toEqual({ ok: true, value: 10 })
    expect(peak).toBe(SCRIPT_LIMITS.commandsInFlight)
  })

  it('stops a snippet that waits on nothing', async () => {
    expect(await runScript(`await new Promise(() => {})`, echo)).toEqual({
      ok: false,
      message: 'The script is waiting on something that never finishes, so it was stopped.'
    })
  })
})
