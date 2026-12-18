import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { homeEnv } from '../../src/main/env/home-env'
import { keepsRealHome, keptSystemEnv, makeTestHome, testHomeFolders } from '../test-home'

it.each([
  [{}, false],
  [{ MOLY_SELFCHECK: '1' }, true],
  [{ MOLY_KEYCHAIN_TEST: '1' }, true],
  [{ MOLY_KEYCHAIN_TEST: 'true' }, true]
] as const)('keeps the real HOME for %j: %s', (env, expected) => {
  expect(keepsRealHome(env)).toBe(expected)
})

it('keeps only PATH from the macOS environment', () => {
  expect(keptSystemEnv({ PATH: '/bin', SECRET: 'x', HOME: '/real' }, 'mac')).toStrictEqual({
    PATH: '/bin'
  })
})

it('keeps Windows system variables in any case, spelled upper-case, and no secret or profile folder', () => {
  expect(
    keptSystemEnv(
      {
        PATH: 'C:\\bin',
        SYSTEMROOT: 'C:\\Windows',
        comspec: 'C:\\Windows\\cmd.exe',
        USERNAME: 'tester',
        USERPROFILE: 'C:\\Users\\me',
        GH_TOKEN: 'x'
      },
      'windows'
    )
  ).toStrictEqual({
    PATH: 'C:\\bin',
    SYSTEMROOT: 'C:\\Windows',
    COMSPEC: 'C:\\Windows\\cmd.exe',
    USERNAME: 'tester'
  })
})

it('lists the folders each system needs before use', () => {
  expect(testHomeFolders('C:\\h', 'windows')).toStrictEqual([
    'C:\\h',
    'C:\\h\\AppData\\Roaming',
    'C:\\h\\AppData\\Local\\Temp'
  ])
  expect(testHomeFolders('/tmp/h', 'mac')).toStrictEqual(['/tmp/h'])
})

it('makeTestHome creates the macOS home and returns its env', () => {
  const parent = mkdtempSync(join(tmpdir(), 'moly-test-home-'))
  try {
    const home = join(parent, 'home')
    expect(makeTestHome(home, 'mac')).toStrictEqual(homeEnv(home, 'mac'))
    expect(existsSync(home)).toBe(true)
  } finally {
    rmSync(parent, { recursive: true, force: true })
  }
})
