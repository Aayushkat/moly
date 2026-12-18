import { describe, expect, it } from 'vitest'
import {
  HOME_ENV_NAMES,
  homeEnv,
  homeFolders,
  profileEnv,
  withSystemEnv
} from '../../src/main/env/home-env'

const home = 'C:\\Users\\a\\molylab\\homes\\s1'

describe('profileEnv', () => {
  it('points every Windows profile variable at the home', () => {
    expect(profileEnv(home, 'windows')).toStrictEqual({
      HOME: home,
      USERPROFILE: home,
      HOMEDRIVE: 'C:',
      HOMEPATH: '\\Users\\a\\molylab\\homes\\s1'
    })
  })

  it('splits a UNC home at its share', () => {
    expect(profileEnv('\\\\srv\\share\\h', 'windows')).toMatchObject({
      USERPROFILE: '\\\\srv\\share\\h',
      HOMEDRIVE: '\\\\srv\\share',
      HOMEPATH: '\\h'
    })
  })

  it('gives a drive root the HOMEPATH of a single backslash', () => {
    expect(profileEnv('D:\\', 'windows')).toMatchObject({ HOMEDRIVE: 'D:', HOMEPATH: '\\' })
  })

  it('keeps spaces and non-ASCII letters as written', () => {
    expect(profileEnv('C:\\Users\\Zoë M\\h', 'windows')).toMatchObject({
      USERPROFILE: 'C:\\Users\\Zoë M\\h',
      HOMEPATH: '\\Users\\Zoë M\\h'
    })
  })

  it('writes a forward-slash Windows home with backslashes', () => {
    expect(profileEnv('C:/Users/t', 'windows')).toMatchObject({
      USERPROFILE: 'C:\\Users\\t',
      HOMEPATH: '\\Users\\t'
    })
  })

  it('sets only HOME on the Mac', () => {
    expect(profileEnv('/h', 'mac')).toStrictEqual({ HOME: '/h' })
  })
})

describe('homeEnv', () => {
  it('moves AppData and the temp folders into a Windows home', () => {
    expect(homeEnv(home, 'windows')).toStrictEqual({
      ...profileEnv(home, 'windows'),
      APPDATA: `${home}\\AppData\\Roaming`,
      LOCALAPPDATA: `${home}\\AppData\\Local`,
      TEMP: `${home}\\AppData\\Local\\Temp`,
      TMP: `${home}\\AppData\\Local\\Temp`
    })
  })

  it('points TEMP and TMP at a given temp folder on Windows', () => {
    expect(homeEnv(home, 'windows', 'C:\\t')).toMatchObject({ TEMP: 'C:\\t', TMP: 'C:\\t' })
  })

  it('keeps the two macOS shapes', () => {
    expect(homeEnv('/h', 'mac')).toStrictEqual({ HOME: '/h' })
    expect(homeEnv('/h', 'mac', '/t')).toStrictEqual({ HOME: '/h', TMPDIR: '/t' })
  })

  it.each(['mac', 'windows'] as const)('names every variable it can set on %s', (platform) => {
    expect([...HOME_ENV_NAMES[platform]].sort()).toStrictEqual(
      Object.keys(homeEnv(home, platform, 'C:\\t')).sort()
    )
  })
})

it('lists the folders a Windows home needs and none on the Mac', () => {
  expect(homeFolders(home, 'windows')).toStrictEqual([
    `${home}\\AppData\\Roaming`,
    `${home}\\AppData\\Local\\Temp`
  ])
  expect(homeFolders(home, 'windows', 'C:\\t')).toStrictEqual([
    `${home}\\AppData\\Roaming`,
    `${home}\\AppData\\Local`
  ])
  expect(homeFolders('/h', 'mac')).toStrictEqual([])
})

describe('withSystemEnv', () => {
  const own = {
    SYSTEMROOT: 'C:\\Windows',
    WINDIR: 'C:\\Windows',
    COMSPEC: 'C:\\Windows\\system32\\cmd.exe',
    PATHEXT: '.COM;.EXE;.BAT;.CMD',
    GH_TOKEN: 'tok',
    USERPROFILE: 'C:\\Users\\real'
  }

  it('adds the system variables a Windows child lacks, and nothing personal', () => {
    expect(withSystemEnv({ PATH: 'x' }, own)).toStrictEqual({
      PATH: 'x',
      SYSTEMROOT: 'C:\\Windows',
      WINDIR: 'C:\\Windows',
      COMSPEC: 'C:\\Windows\\system32\\cmd.exe',
      PATHEXT: '.COM;.EXE;.BAT;.CMD'
    })
  })

  it("never overwrites the caller's value", () => {
    expect(withSystemEnv({ COMSPEC: 'C:\\own.exe' }, own)['COMSPEC']).toBe('C:\\own.exe')
  })
})
