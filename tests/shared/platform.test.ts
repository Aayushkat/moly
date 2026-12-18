import { describe, expect, it } from 'vitest'
import {
  detectPlatform,
  platformArg,
  platformFromArgv,
  rendererPlatform
} from '../../src/shared/platform'

describe('detectPlatform', () => {
  it('maps the two supported systems', () => {
    expect(detectPlatform('darwin')).toBe('mac')
    expect(detectPlatform('win32')).toBe('windows')
  })

  it.each(['linux', 'freebsd', ''])('returns null for %j', (system) => {
    expect(detectPlatform(system)).toBeNull()
  })
})

describe('rendererPlatform', () => {
  it('applies a forced platform', () => {
    expect(rendererPlatform('mac', 'windows')).toBe('windows')
  })

  it('keeps the actual platform without an override or with an unknown one', () => {
    expect(rendererPlatform('mac', undefined)).toBe('mac')
    expect(rendererPlatform('windows', 'beos')).toBe('windows')
  })
})

describe('platformFromArgv', () => {
  it('reads the platform argument among others', () => {
    expect(platformFromArgv(['electron', '--foo', '--moly-platform=windows'])).toBe('windows')
  })

  it('returns null without the argument or with an unsupported value', () => {
    expect(platformFromArgv(['electron', '--foo'])).toBeNull()
    expect(platformFromArgv(['--moly-platform=linux'])).toBeNull()
  })

  it.each(['mac', 'windows'] as const)('round-trips %s through platformArg', (platform) => {
    expect(platformFromArgv([platformArg(platform)])).toBe(platform)
  })
})
