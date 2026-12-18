import { describe, expect, it } from 'vitest'
import { claudeRulePath, pathSpellings } from '../../src/main/accounts/rule-path'
import { t } from '../../src/renderer/src/strings/t'

describe('claudeRulePath', () => {
  it("writes a Windows path in Claude's POSIX form: lower-case drive, forward slashes, the ** suffix kept", () => {
    expect(claudeRulePath('C:\\Users\\Test User\\molylab\\accounts\\claude\\1/**', 'windows')).toBe(
      '//c/Users/Test User/molylab/accounts/claude/1/**'
    )
    expect(claudeRulePath('D:\\x', 'windows')).toBe('//d/x')
  })

  it('refuses a network share rather than write a rule that matches nothing', () => {
    expect(() => claudeRulePath('\\\\srv\\share\\x', 'windows')).toThrow(
      t('errors.isolation.unprotectedPath', { path: '\\\\srv\\share\\x' })
    )
  })

  it('writes a macOS path with one more leading slash', () => {
    expect(claudeRulePath('/Users/Test User/x', 'mac')).toBe('//Users/Test User/x')
  })
})

describe('pathSpellings', () => {
  it('gives the PowerShell, mixed and Git Bash spellings on Windows and the path alone on macOS', () => {
    expect(pathSpellings('C:\\Users\\a\\x', 'windows')).toEqual([
      'C:\\Users\\a\\x',
      'C:/Users/a/x',
      '/c/Users/a/x'
    ])
    expect(pathSpellings('/Users/a/x', 'mac')).toEqual(['/Users/a/x'])
  })
})
