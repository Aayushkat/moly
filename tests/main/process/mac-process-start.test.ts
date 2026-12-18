import { describe, expect, it } from 'vitest'
import { macStartedAt, parseElapsed, type RunPs } from '../../../src/main/process/mac-process-start'
import { tEnglish } from '../../../src/renderer/src/strings/t'

describe('parseElapsed', () => {
  it.each([
    ['   00:07\n', 7_000],
    ['12:34', (12 * 60 + 34) * 1000],
    ['01:02:03', (3600 + 2 * 60 + 3) * 1000],
    ['2-01:02:03', ((2 * 24 + 1) * 3600 + 2 * 60 + 3) * 1000]
  ])('reads ps elapsed time %j', (text, ms) => {
    expect(parseElapsed(text)).toBe(ms)
  })

  it.each(['', '7', '1-02:03', 'a:b'])('refuses %j', (text) => {
    expect(parseElapsed(text)).toBeNull()
  })
})

describe('macStartedAt', () => {
  const NOW = 1_700_000_100_000

  it('tells the start from the elapsed time', () => {
    const calls: string[][] = []
    const ps: RunPs = (args) => {
      calls.push([...args])
      return '01:40\n'
    }
    expect(macStartedAt(42, ps, NOW)).toBe(NOW - 100_000)
    expect(calls).toEqual([['-o', 'etime=', '-p', '42']])
  })

  it('is null when no process has the pid', () => {
    const ps: RunPs = () => {
      throw Object.assign(new Error('Command failed'), { status: 1, stdout: '' })
    }
    expect(macStartedAt(42, ps, NOW)).toBeNull()
  })

  it('throws when ps fails otherwise or prints something else', () => {
    const killed: RunPs = () => {
      throw Object.assign(new Error('spawnSync /bin/ps ETIMEDOUT'), { code: 'ETIMEDOUT' })
    }
    expect(() => macStartedAt(42, killed, NOW)).toThrow(
      tEnglish('errors.macProcessStartUnreadable', { pid: 42, code: 'ETIMEDOUT' })
    )
    expect(() => macStartedAt(42, () => 'garbage', NOW)).toThrow(
      tEnglish('errors.macProcessStartUnreadable', { pid: 42, code: 'output' })
    )
  })
})
