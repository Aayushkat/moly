import { describe, expect, it, vi } from 'vitest'
import { lockGone, removeFolder, renameHeld, renameHeldSync } from '../../src/main/busy-file'
import { fileFailed } from '../../src/main/errno'
import { t } from '../../src/renderer/src/strings/t'
import type { Platform } from '../../src/shared/platform'

const fsError = (code: string, path?: string): NodeJS.ErrnoException =>
  Object.assign(new Error(`${code}: failed`), { code }, path === undefined ? {} : { path })

interface Run {
  outcome: unknown
  calls: number
  slept: number[]
}

// Fails with `errors` in order, then succeeds.
function failing(errors: readonly Error[]): () => void {
  let calls = 0
  return () => {
    const error = errors[calls++]
    if (error) throw error
  }
}

describe('renameHeld', () => {
  async function run(platform: Platform, errors: readonly Error[]): Promise<Run> {
    const step = failing(errors)
    const rename = vi.fn(async () => step())
    const slept: number[] = []
    const sleep = async (ms: number): Promise<void> => {
      slept.push(ms)
    }
    const outcome = await renameHeld('a.tmp', 'a', { platform, rename, sleep }).then(
      () => null,
      (error: unknown) => error
    )
    return { outcome, calls: rename.mock.calls.length, slept }
  }

  it('retries a held file on Windows and succeeds once it is let go', async () => {
    expect(await run('windows', [fsError('EPERM'), fsError('EPERM')])).toEqual({
      outcome: null,
      calls: 3,
      slept: [50, 100]
    })
  })

  it.each(['EPERM', 'EACCES', 'EBUSY'])('counts %s as held on Windows', async (code) => {
    expect((await run('windows', [fsError(code)])).calls).toBe(2)
  })

  it.each(['ENOENT', 'EXDEV'])('throws %s at once on Windows', async (code) => {
    const error = fsError(code)
    expect(await run('windows', [error])).toEqual({ outcome: error, calls: 1, slept: [] })
  })

  it('gives up after six attempts on Windows and rethrows the last error as is', async () => {
    const errors = Array.from({ length: 6 }, () => fsError('EBUSY'))
    expect(await run('windows', errors)).toEqual({
      outcome: errors[5],
      calls: 6,
      slept: [50, 100, 150, 200, 250]
    })
  })

  it('makes one attempt on the Mac', async () => {
    const error = fsError('EPERM')
    expect(await run('mac', [error])).toEqual({ outcome: error, calls: 1, slept: [] })
  })
})

describe('renameHeldSync', () => {
  function run(platform: Platform, errors: readonly Error[]): Run {
    const rename = vi.fn(failing(errors))
    const slept: number[] = []
    let outcome: unknown = null
    try {
      renameHeldSync('a.tmp', 'a', { platform, rename, sleep: (ms) => slept.push(ms) })
    } catch (error) {
      outcome = error
    }
    return { outcome, calls: rename.mock.calls.length, slept }
  }

  it('retries a held file on Windows and succeeds once it is let go', () => {
    expect(run('windows', [fsError('EPERM'), fsError('EPERM')])).toEqual({
      outcome: null,
      calls: 3,
      slept: [50, 100]
    })
  })

  it.each(['EPERM', 'EACCES', 'EBUSY'])('counts %s as held on Windows', (code) => {
    expect(run('windows', [fsError(code)]).calls).toBe(2)
  })

  it.each(['ENOENT', 'EXDEV'])('throws %s at once on Windows', (code) => {
    const error = fsError(code)
    expect(run('windows', [error])).toEqual({ outcome: error, calls: 1, slept: [] })
  })

  it('gives up after six attempts on Windows and rethrows the last error as is', () => {
    const errors = Array.from({ length: 6 }, () => fsError('EACCES'))
    expect(run('windows', errors)).toEqual({
      outcome: errors[5],
      calls: 6,
      slept: [50, 100, 150, 200, 250]
    })
  })

  it('makes one attempt on the Mac', () => {
    const error = fsError('EBUSY')
    expect(run('mac', [error])).toEqual({ outcome: error, calls: 1, slept: [] })
  })
})

describe('removeFolder', () => {
  async function options(platform: Platform): Promise<unknown> {
    const rm = vi.fn<(path: string, options: unknown) => Promise<void>>(async () => undefined)
    await removeFolder('C:\\work', { platform, rm })
    expect(rm).toHaveBeenCalledTimes(1)
    return rm.mock.calls[0]?.[1]
  }

  it('lets Node retry a held entry on Windows', async () => {
    expect(await options('windows')).toEqual({
      recursive: true,
      force: true,
      maxRetries: 8,
      retryDelay: 100
    })
  })

  it('makes one attempt with no retries on the Mac', async () => {
    expect(await options('mac')).toMatchObject({ maxRetries: 0 })
  })
})

describe('lockGone', () => {
  async function run(
    platform: Platform,
    presentChecks: number
  ): Promise<{ gone: boolean; checks: number; slept: number[] }> {
    let checks = 0
    const present = (): boolean => checks++ < presentChecks
    const slept: number[] = []
    const sleep = async (ms: number): Promise<void> => {
      slept.push(ms)
    }
    return { gone: await lockGone('index.lock', { platform, present, sleep }), checks, slept }
  }

  it('waits on Windows for a lock that goes away', async () => {
    expect(await run('windows', 2)).toEqual({ gone: true, checks: 3, slept: [50, 100] })
  })

  it('reports a lock still there after the last wait on Windows', async () => {
    expect(await run('windows', Infinity)).toEqual({
      gone: false,
      checks: 6,
      slept: [50, 100, 150, 200, 250]
    })
  })

  it('checks once on the Mac', async () => {
    expect(await run('mac', Infinity)).toEqual({ gone: false, checks: 1, slept: [] })
  })
})

describe('fileFailed', () => {
  it('names the held entry inside the folder on Windows', () => {
    const error = fsError('EBUSY', 'C:\\a\\b.txt')
    expect(fileFailed('C:\\a', error, 'windows').message).toBe(
      t('errors.fileHeld', { path: 'C:\\a\\b.txt', code: 'EBUSY' })
    )
  })

  it('names the path it was given when the error names none', () => {
    expect(fileFailed('C:\\a', fsError('EPERM'), 'windows').message).toBe(
      t('errors.fileHeld', { path: 'C:\\a', code: 'EPERM' })
    )
  })

  it('keeps the plain message on the Mac and for other codes on Windows', () => {
    const plain = (code: string): string => t('errors.fileFailed', { path: 'C:\\a', code })
    expect(fileFailed('C:\\a', fsError('EBUSY', 'C:\\a\\b.txt'), 'mac').message).toBe(
      plain('EBUSY')
    )
    expect(fileFailed('C:\\a', fsError('ENOENT'), 'windows').message).toBe(plain('ENOENT'))
  })
})
