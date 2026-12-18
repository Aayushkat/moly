import { posix, win32 } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  diagnosticEntries,
  environmentFacts,
  tailText,
  type DiagnosticFacts
} from '../../../src/main/diagnostics/facts'
import { REDACTED } from '../../../src/main/diagnostics/redact'
import type { Platform } from '../../../src/shared/platform'

// Made up in the GitHub token shape; assembled so no literal looks like a real key.
const PLANTED = `ghp_${'Fake0'.repeat(8)}`
const HIDDEN_VALUE = 'value-that-must-not-show'

function factsFor(platform: Platform): DiagnosticFacts {
  const path = platform === 'windows' ? win32 : posix
  const home = platform === 'windows' ? 'C:\\Users\\Олена Test' : '/Users/test'
  const shims = path.join(home, 'molylab', 'shims')
  const env =
    platform === 'windows'
      ? {
          Path: 'C:\\Windows',
          PATH: `C:\\Windows;C:\\tools\\${PLANTED}`,
          PATHEXT: '.COM;.EXE;.CMD',
          SECRET_THING: HIDDEN_VALUE
        }
      : { PATH: `/usr/bin:/opt/${PLANTED}`, SHELL: '/bin/zsh', SECRET_THING: HIDDEN_VALUE }
  const shimNames = platform === 'windows' ? ['gh', 'gh.cmd'] : ['gh']
  return {
    createdAt: '2026-12-01T10:00:00.000Z',
    build: {
      version: '0.1.0',
      builtAt: '2026-11-30T09:00:00.000Z',
      commit: '0123456789abcdef0123456789abcdef01234567',
      packaged: true,
      electron: '39.0.0',
      chrome: '142.0.0',
      node: '22.0.0'
    },
    system: {
      platform,
      osVersion: 'test',
      arch: 'x64',
      locale: 'en-US',
      memoryMb: 16384,
      displays: [{ width: 1920, height: 1080, scale: 1.5 }],
      executable: path.join(home, 'Moly Lab.exe'),
      userData: path.join(home, 'AppData', 'Roaming', 'Moly Lab'),
      molyHome: path.join(home, 'molylab'),
      worktreeRoot: path.join(home, 'molylab', 'worktrees')
    },
    environment: { ...environmentFacts(env, platform), error: null },
    programs: [
      {
        name: 'gh',
        command: path.join(home, 'bin', 'gh'),
        args: [],
        version: '2.80.0',
        error: null
      },
      {
        name: 'claude',
        command: null,
        args: [],
        version: null,
        error: 'claude not found on PATH'
      }
    ],
    gitBash: { bash: null, error: null },
    shims: {
      folder: shims,
      files: [
        ...shimNames.map((name) => ({
          name,
          bytes: 10,
          modified: '2026-12-01T09:00:00.000Z',
          text: `exec gh --token ${PLANTED}`,
          error: null
        })),
        {
          name: 'notes.txt',
          bytes: 4,
          modified: '2026-12-01T09:00:00.000Z',
          text: null,
          error: null
        }
      ],
      error: null
    },
    logs: [
      { name: 'exit.log', text: `quit with ${PLANTED}\n`, cutFrom: null, error: null },
      { name: 'start.log', text: null, cutFrom: null, error: null },
      { name: 'restart-problems.jsonl', text: null, cutFrom: null, error: 'Refused a link' }
    ]
  }
}

describe.each<Platform>(['mac', 'windows'])('diagnosticEntries on %s', (platform) => {
  const entries = diagnosticEntries(factsFor(platform))
  const all = entries.map(({ text }) => text).join('\n')

  it('returns the fixed files plus one per read shim and present log', () => {
    expect(entries.map(({ name }) => name)).toEqual([
      'README.txt',
      'build.json',
      'system.json',
      'environment.json',
      'programs.json',
      'shims/listing.json',
      ...(platform === 'windows' ? ['shims/gh', 'shims/gh.cmd'] : ['shims/gh']),
      'logs/listing.json',
      'logs/exit.log'
    ])
  })

  it('redacts a token planted in a log, a shim and a PATH entry', () => {
    expect(factsFor(platform).environment.pathEntries.join()).toContain(PLANTED)
    expect(all).not.toContain(PLANTED)
    expect(entries.find(({ name }) => name === 'logs/exit.log')?.text).toBe(
      `quit with ${REDACTED}\n`
    )
    expect(entries.find(({ name }) => name === 'shims/gh')?.text).toBe(
      `exec gh --token ${REDACTED}`
    )
  })

  it('names a variable outside the shown list without its value', () => {
    const environment = JSON.parse(
      entries.find(({ name }) => name === 'environment.json')?.text ?? ''
    ) as DiagnosticFacts['environment']
    expect(environment.variableNames).toContain('SECRET_THING')
    expect(all).not.toContain(HIDDEN_VALUE)
  })
})

describe('environmentFacts', () => {
  it('on Windows shows both PATH spellings by name, splits the upper-case one and matches names in any case', () => {
    const facts = environmentFacts(
      { Path: 'C:\\a', PATH: 'C:\\Windows;C:\\Program Files\\Git\\cmd', Pathext: '.EXE' },
      'windows'
    )
    expect(facts.variableNames).toEqual(['PATH', 'Path', 'Pathext'])
    expect(facts.pathEntries).toEqual(['C:\\Windows', 'C:\\Program Files\\Git\\cmd'])
    expect(facts.shown).toEqual({ Pathext: '.EXE' })
  })

  it('on macOS splits PATH by colon and shows HOME', () => {
    expect(environmentFacts({ PATH: '/usr/bin::/bin', HOME: '/Users/test' }, 'mac')).toEqual({
      pathEntries: ['/usr/bin', '/bin'],
      variableNames: ['HOME', 'PATH'],
      shown: { HOME: '/Users/test' }
    })
  })
})

describe('tailText', () => {
  const bytes = (text: string): Buffer => Buffer.from(text, 'utf8')

  it('keeps a file read from its start whole', () => {
    expect(tailText(bytes('a\nb\n'), 0)).toEqual({ text: 'a\nb\n', cutFrom: null })
  })

  it('starts at the first line start inside the bytes and reports the file offset', () => {
    expect(tailText(bytes('line\nsecond\nthird\n'), 6)).toEqual({
      text: 'second\nthird\n',
      cutFrom: 11
    })
    expect(tailText(bytes('\nthird\n'), 17)).toEqual({ text: 'third\n', cutFrom: 18 })
  })

  it('without a line end starts at the first whole character instead of dropping the text', () => {
    const cut = bytes('Олена').subarray(1)
    expect(tailText(cut, 100)).toEqual({ text: 'лена', cutFrom: 101 })
  })
})
