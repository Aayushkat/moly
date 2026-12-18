import { describe, expect, it } from 'vitest'
import {
  hasGitSegment,
  isBelow,
  isDeviceNamespace,
  isGitSegment,
  isUnsafeSegment,
  isWithin,
  pathKey,
  relativeWithin,
  samePath,
  storedForm
} from '../../src/shared/path-rules'
import type { Platform } from '../../src/shared/platform'

const NFC = 'é'.normalize('NFC')
const NFD = 'é'.normalize('NFD')

describe('isWithin', () => {
  it.each<[Platform, string, string, boolean]>([
    ['windows', 'C:\\a\\b', 'C:\\a', true],
    ['windows', 'c:\\A\\B', 'C:/a/', true],
    ['windows', 'C:\\ab', 'C:\\a', false],
    ['windows', 'C:\\a', 'C:\\a', true],
    ['windows', 'C:\\a\\b', 'C:\\', true],
    ['windows', 'D:\\a\\b', 'C:\\a', false],
    ['windows', '\\\\srv\\share\\a\\b', '\\\\srv\\share\\a', true],
    ['windows', '\\\\srv\\share2\\a', '\\\\srv\\share', false],
    ['windows', 'C:\\srv\\share\\a', '\\\\srv\\share', false],
    ['windows', '\\\\?\\C:\\a\\b', 'C:\\a', false],
    ['windows', '\\\\.\\C:\\a', 'C:\\a', false],
    ['windows', '//?/C:/a', 'C:\\a', false],
    ['windows', '\\??\\C:\\a', 'C:\\a', false],
    ['windows', `C:\\a\\${NFC}`, `C:\\a\\${NFD}`, false],
    ['windows', 'a\\b', 'C:\\a', false],
    ['windows', 'C:\\a\\..\\b', 'C:\\a', false],
    ['mac', '/a/b', '/a', true],
    ['mac', '/ab', '/a', false],
    ['mac', '/A/b', '/a', false],
    ['mac', `/a/${NFD}/x`, `/a/${NFC}`, true],
    ['mac', '/a\\b', '/a', false],
    ['mac', '/a//b/', '/a', true],
    ['mac', '/a/../etc', '/a', false],
    ['mac', 'a/b', 'a', false]
  ])('%s: %s in %s is %s', (platform, path, root, result) => {
    expect(isWithin(path, root, platform)).toBe(result)
  })

  it('isBelow is false for the root itself', () => {
    expect(isBelow('C:\\a', 'c:/A/', 'windows')).toBe(false)
    expect(isBelow('C:\\a\\b', 'C:\\a', 'windows')).toBe(true)
    expect(isBelow('/a/', '/a', 'mac')).toBe(false)
  })

  it('every device namespace spelling is refused on windows and none on mac', () => {
    for (const path of ['\\\\?\\C:\\a', '\\\\.\\C:\\a', '//?/C:/a', '//./C:/a', '\\??\\C:\\a']) {
      expect(isDeviceNamespace(path, 'windows')).toBe(true)
      expect(isDeviceNamespace(path, 'mac')).toBe(false)
    }
    expect(isDeviceNamespace('\\\\srv\\share', 'windows')).toBe(false)
  })
})

describe('relativeWithin', () => {
  it("gives the path's own spelling below the root", () => {
    expect(relativeWithin('C:\\Users\\Me\\.claude\\x', 'c:\\users\\me', 'windows')).toBe(
      '.claude/x'
    )
    expect(relativeWithin('C:\\Users\\Me', 'c:\\users\\me', 'windows')).toBe('')
    expect(relativeWithin('C:\\Users\\Other', 'c:\\users\\me', 'windows')).toBeNull()
  })
})

describe('pathKey and samePath', () => {
  it('folds separators, trailing slashes and case on windows', () => {
    expect(pathKey('C:\\Users\\Me\\', 'windows')).toBe('c:/users/me')
    expect(pathKey('C:\\', 'windows')).toBe('c:/')
    expect(pathKey('\\\\Srv\\Share\\', 'windows')).toBe('//srv/share')
    expect(samePath('C:\\Tools\\bin', 'c:/tools/BIN/', 'windows')).toBe(true)
  })

  it('keeps case and folds Unicode form on mac', () => {
    expect(pathKey('/', 'mac')).toBe('/')
    expect(samePath('/A', '/a', 'mac')).toBe(false)
    expect(samePath(`/x/${NFD}//`, `/x/${NFC}`, 'mac')).toBe(true)
  })
})

describe('isGitSegment', () => {
  it.each([
    '.git',
    '.GIT',
    '.git.',
    '.git ',
    '.git. .',
    'GIT~1',
    'git~12',
    '.git::$INDEX_ALLOCATION'
  ])('windows: %s is .git', (segment) => expect(isGitSegment(segment, 'windows')).toBe(true))

  it.each(['.gitignore', '.github', 'git', 'agit~1'])('windows: %s is not .git', (segment) =>
    expect(isGitSegment(segment, 'windows')).toBe(false)
  )

  it('mac keeps the case-insensitive exact name', () => {
    expect(isGitSegment('.git', 'mac')).toBe(true)
    expect(isGitSegment('.Git', 'mac')).toBe(true)
    expect(isGitSegment('.git.', 'mac')).toBe(false)
    expect(isGitSegment('GIT~1', 'mac')).toBe(false)
  })

  it('hasGitSegment splits on either separator on windows only', () => {
    expect(hasGitSegment('a\\GIT~1\\x', 'windows')).toBe(true)
    expect(hasGitSegment('a\\.git\\x', 'mac')).toBe(false)
  })
})

it('isUnsafeSegment refuses names Win32 would open as another one only on windows', () => {
  for (const segment of ['a:b', 'x.', 'x ', 'GIT~1']) {
    expect(isUnsafeSegment(segment, 'windows')).toBe(true)
    expect(isUnsafeSegment(segment, 'mac')).toBe(false)
  }
  for (const segment of ['', '..', '.GIT']) expect(isUnsafeSegment(segment, 'mac')).toBe(true)
  expect(isUnsafeSegment('notes.md', 'windows')).toBe(false)
})

it('storedForm is NFC on mac and unchanged on windows', () => {
  expect(storedForm(`/x/${NFD}`, 'mac')).toBe(`/x/${NFC}`)
  expect(storedForm(`C:\\${NFD}`, 'windows')).toBe(`C:\\${NFD}`)
})
