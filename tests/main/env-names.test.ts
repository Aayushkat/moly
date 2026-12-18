import { expect, it } from 'vitest'
import { normaliseEnvNames } from '../../src/main/env/env-names'

it('keeps the upper-case spelling when Path and PATH collide on Windows', () => {
  expect(normaliseEnvNames({ Path: 'a', PATH: 'b' }, 'windows')).toEqual({ PATH: 'b' })
  expect(normaliseEnvNames({ PATH: 'b', Path: 'a' }, 'windows')).toEqual({ PATH: 'b' })
})

it('upper-cases every name on Windows', () => {
  expect(normaliseEnvNames({ Path: 'a' }, 'windows')).toEqual({ PATH: 'a' })
  expect(
    normaliseEnvNames({ Anthropic_Api_Key: 'x', SystemRoot: 'C:\\Windows' }, 'windows')
  ).toEqual({ ANTHROPIC_API_KEY: 'x', SYSTEMROOT: 'C:\\Windows' })
})

it('drops undefined values and lets the upper-case spelling win over an earlier lower-case one', () => {
  expect(normaliseEnvNames({ A: '2', a: '1', b: undefined }, 'windows')).toEqual({ A: '2' })
})

it('keeps the last spelling when none is upper-case', () => {
  expect(normaliseEnvNames({ Foo_Bar: '1', foo_bar: '2' }, 'windows')).toEqual({ FOO_BAR: '2' })
})

it('returns the same object on macOS', () => {
  const env = { Path: 'a', PATH: 'b', b: undefined }
  expect(normaliseEnvNames(env, 'mac')).toBe(env)
})
