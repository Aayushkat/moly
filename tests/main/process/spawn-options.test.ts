import { describe, expect, it } from 'vitest'
import { startOptions } from '../../../src/main/process/spawn-options'

describe('startOptions on the Mac', () => {
  it('returns the options themselves when they name a folder', () => {
    const options = { cwd: '/w', detached: true, stdio: 'pipe' as const, env: { Path: 'a' } }
    expect(startOptions(options, 'mac', {})).toBe(options)
    expect(options.env).toEqual({ Path: 'a' })
  })

  it('starts a child that names no folder in an empty one macOS does not protect', () => {
    expect(startOptions({ detached: true }, 'mac', {})).toEqual({
      detached: true,
      cwd: '/var/empty'
    })
  })
})

describe('startOptions on Windows', () => {
  it('hides the console and drops detached', () => {
    expect(startOptions({ detached: true, cwd: 'C:\\w' }, 'windows', {})).toEqual({
      detached: false,
      windowsHide: true,
      cwd: 'C:\\w'
    })
  })

  it('hides the console when nothing was asked', () => {
    expect(startOptions({}, 'windows', {})).toEqual({ detached: false, windowsHide: true })
  })

  it('does not let a caller show the console', () => {
    expect(startOptions({ windowsHide: false }, 'windows', {}).windowsHide).toBe(true)
  })

  it('gives the child one upper-case spelling per variable, the explicit PATH winning', () => {
    const env = { Path: 'C:\\inherited', PATH: 'C:\\moly', Gh_Token: 'tok' }
    expect(startOptions({ env }, 'windows', {}).env).toEqual({ PATH: 'C:\\moly', GH_TOKEN: 'tok' })
  })

  it("adds Moly's SYSTEMROOT to a minimal env, whatever its spelling", () => {
    const own = { SystemRoot: 'C:\\Windows', USERPROFILE: 'C:\\Users\\real' }
    expect(startOptions({ env: { PATH: 'x' } }, 'windows', own).env).toStrictEqual({
      PATH: 'x',
      SYSTEMROOT: 'C:\\Windows'
    })
  })

  it('leaves the env out when none was given, so the child inherits everything', () => {
    expect(startOptions({}, 'windows', { SYSTEMROOT: 'C:\\Windows' })).not.toHaveProperty('env')
  })

  it('leaves the input untouched', () => {
    const options = { detached: true }
    startOptions(options, 'windows', {})
    expect(options).toEqual({ detached: true })
  })
})
