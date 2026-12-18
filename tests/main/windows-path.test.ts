import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  expandEnvRefs,
  mergeWindowsPath,
  parseRegQuery,
  type RegistryValues
} from '../../src/main/env/windows-path'

const fixture = (name: string): string =>
  readFileSync(join(__dirname, '..', 'fixtures', name), 'utf8')

const values = (entries: Record<string, string>): RegistryValues => new Map(Object.entries(entries))

describe('parseRegQuery', () => {
  it('reads the user key fixture, written from the documented `reg query` output format', () => {
    const user = parseRegQuery(fixture('reg-query-user.txt'))
    expect(user?.get('PATH')).toBe('%USERPROFILE%\\.local\\bin;C:\\Tools;%TOOLS_HOME%\\bin;')
    expect(user?.get('TOOLS_HOME')).toBe('D:\\toolchain')
    expect(user?.get('EMPTY_NOTE')).toBe('')
  })

  it('reads the same output with LF line ends', () => {
    const lf = fixture('reg-query-machine.txt').replace(/\r\n/g, '\n')
    expect(parseRegQuery(lf)).toEqual(parseRegQuery(fixture('reg-query-machine.txt')))
    expect(parseRegQuery(lf)?.get('PATH')).toBe(
      '%SystemRoot%\\system32;%SystemRoot%;C:\\Program Files\\Git\\cmd;C:\\Tools\\'
    )
  })

  it('skips values that are not text', () => {
    const output =
      'HKEY_CURRENT_USER\\Environment\n    Flag    REG_DWORD    0x1\n    A    REG_SZ    b\n'
    expect(parseRegQuery(output)).toEqual(values({ A: 'b' }))
  })

  it('treats output without a key header as unread', () => {
    expect(parseRegQuery('    Path    REG_SZ    C:\\Tools\n')).toBeNull()
  })
})

describe('expandEnvRefs', () => {
  const lookup = (name: string): string | undefined =>
    name === 'USERPROFILE' ? 'C:\\Users\\engineer' : undefined

  it('expands a reference whatever its letter case', () => {
    expect(expandEnvRefs('%userprofile%\\x', lookup)).toBe('C:\\Users\\engineer\\x')
  })

  it('leaves an unknown reference in place', () => {
    expect(expandEnvRefs('%NOPE%\\x', lookup)).toBe('%NOPE%\\x')
  })

  it('expands once, not recursively', () => {
    expect(expandEnvRefs('%A%', (name) => (name === 'A' ? '%USERPROFILE%' : undefined))).toBe(
      '%USERPROFILE%'
    )
  })
})

describe('mergeWindowsPath', () => {
  const env = { SYSTEMROOT: 'C:\\Windows', USERPROFILE: 'C:\\Users\\engineer' }

  it('puts machine entries, then user entries, then entries only the inherited PATH has', () => {
    expect(
      mergeWindowsPath({
        machine: parseRegQuery(fixture('reg-query-machine.txt')),
        user: parseRegQuery(fixture('reg-query-user.txt')),
        inherited: 'C:\\Windows\\system32;C:\\old',
        env
      }).split(';')
    ).toEqual([
      'C:\\Windows\\system32',
      'C:\\Windows',
      'C:\\Program Files\\Git\\cmd',
      'C:\\Tools\\',
      'C:\\Users\\engineer\\.local\\bin',
      'D:\\toolchain\\bin',
      'C:\\old'
    ])
  })

  it('lets a stale inherited entry lose to the registry order', () => {
    expect(
      mergeWindowsPath({
        machine: null,
        user: values({ PATH: 'C:\\Tools;C:\\new' }),
        inherited: 'C:\\old;C:\\Tools',
        env
      })
    ).toBe('C:\\Tools;C:\\new;C:\\old')
  })

  it('treats another letter case or a trailing separator as the same folder', () => {
    expect(
      mergeWindowsPath({
        machine: values({ PATH: 'C:\\Tools\\' }),
        user: values({ PATH: 'c:\\tools' }),
        inherited: 'C:\\TOOLS',
        env
      })
    ).toBe('C:\\Tools\\')
  })

  it('drops unresolved, relative and empty entries', () => {
    expect(
      mergeWindowsPath({
        machine: null,
        user: values({ PATH: '%MISSING%\\bin;tools;;  ;C:\\ok' }),
        inherited: '.\\bin',
        env
      })
    ).toBe('C:\\ok')
  })

  it('drops an entry reg.exe could not decode and keeps the rest of that key', () => {
    const user = parseRegQuery(
      'HKEY_CURRENT_USER\\Environment\n' +
        '    Path    REG_EXPAND_SZ    C:\\Users\\Jos\uFFFD\\bin;%BAD%\\x;C:\\new\n' +
        '    BAD    REG_SZ    C:\\Caf?\n' +
        '    DATABASE_URL    REG_SZ    postgres://db/app?sslmode=require\n'
    )
    expect(mergeWindowsPath({ machine: null, user, inherited: 'C:\\old', env })).toBe(
      'C:\\new;C:\\old'
    )
  })

  it('resolves a variable the registry defines before the inherited env', () => {
    expect(
      mergeWindowsPath({
        machine: null,
        user: values({ PATH: '%TOOLS_HOME%\\bin', TOOLS_HOME: 'D:\\fresh' }),
        inherited: '',
        env: { ...env, TOOLS_HOME: 'D:\\stale' }
      })
    ).toBe('D:\\fresh\\bin')
  })

  it('returns the inherited PATH without duplicates when neither key was read', () => {
    expect(
      mergeWindowsPath({ machine: null, user: null, inherited: 'C:\\a;C:\\b;c:\\A\\', env })
    ).toBe('C:\\a;C:\\b')
  })
})
