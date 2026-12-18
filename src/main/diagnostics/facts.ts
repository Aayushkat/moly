import { posix, win32 } from 'node:path'
import { t } from '../../renderer/src/strings/t'
import type { Platform } from '../../shared/platform'
import type { CliName } from '../agents/adapters'
import { normaliseEnvNames } from '../env/env-names'
import { redactSecrets } from './redact'

export interface ProgramFact {
  name: CliName
  /** What Moly would start. */
  command: string | null
  /** Leading arguments, such as the script after node.exe for an npm launcher. */
  args: string[]
  version: string | null
  /** The message Moly would show when the lookup or the version probe failed. */
  error: string | null
}

export interface ShimFileFact {
  name: string
  /** Null when the file could not be looked at. */
  bytes: number | null
  modified: string | null
  /** Only for the launcher names Moly writes. */
  text: string | null
  error: string | null
}

/** A missing log has neither text nor error. */
export interface LogFact {
  name: string
  text: string | null
  cutFrom: number | null
  error: string | null
}

export interface DiagnosticFacts {
  createdAt: string
  build: {
    version: string
    builtAt: string
    commit: string
    packaged: boolean
    electron: string
    chrome: string
    node: string
  }
  system: {
    platform: Platform
    osVersion: string
    arch: string
    locale: string
    memoryMb: number
    displays: { width: number; height: number; scale: number }[]
    executable: string
    userData: string
    molyHome: string
    worktreeRoot: string
  }
  environment: {
    pathEntries: string[]
    variableNames: string[]
    shown: Record<string, string>
    error: string | null
  }
  programs: ProgramFact[]
  gitBash: { bash: string | null; error: string | null }
  shims: { folder: string; files: ShimFileFact[]; error: string | null }
  logs: LogFact[]
}

// Variables whose value says how programs are found and where Windows profile folders sit; every other
// variable appears by name only.
const SHOWN_VARIABLES = [
  'PATHEXT',
  'ComSpec',
  'SystemRoot',
  'windir',
  'USERPROFILE',
  'APPDATA',
  'LOCALAPPDATA',
  'TEMP',
  'HOME',
  'SHELL',
  'LANG'
]

export function environmentFacts(
  env: NodeJS.ProcessEnv,
  platform: Platform
): Omit<DiagnosticFacts['environment'], 'error'> {
  const defined = Object.entries(env).filter(
    (entry): entry is [string, string] => entry[1] !== undefined
  )
  const key = (name: string): string => (platform === 'windows' ? name.toUpperCase() : name)
  const shownKeys = new Set(SHOWN_VARIABLES.map(key))
  const pathValue = normaliseEnvNames(env, platform)['PATH'] ?? ''
  const delimiter = platform === 'windows' ? win32.delimiter : posix.delimiter
  return {
    pathEntries: pathValue.split(delimiter).filter(Boolean),
    variableNames: defined.map(([name]) => name).sort(),
    shown: Object.fromEntries(defined.filter(([name]) => shownKeys.has(key(name))))
  }
}

const json = (value: unknown): string => `${JSON.stringify(value, null, 2)}\n`

/** The files of the zip, each text passed through redactSecrets; the zip holds nothing else. */
export function diagnosticEntries(facts: DiagnosticFacts): { name: string; text: string }[] {
  const entries = [
    { name: 'README.txt', text: `${t('diagnostics.readme')}\n` },
    { name: 'build.json', text: json({ createdAt: facts.createdAt, ...facts.build }) },
    { name: 'system.json', text: json(facts.system) },
    { name: 'environment.json', text: json(facts.environment) },
    { name: 'programs.json', text: json({ programs: facts.programs, gitBash: facts.gitBash }) },
    {
      name: 'shims/listing.json',
      text: json({
        ...facts.shims,
        files: facts.shims.files.map(({ text, ...file }) => ({ ...file, read: text !== null }))
      })
    },
    ...facts.shims.files.flatMap(({ name, text }) =>
      text === null ? [] : [{ name: `shims/${name}`, text }]
    ),
    {
      name: 'logs/listing.json',
      text: json(facts.logs.map(({ text, ...log }) => ({ ...log, present: text !== null })))
    },
    ...facts.logs.flatMap(({ name, text }) =>
      text === null ? [] : [{ name: `logs/${name}`, text }]
    )
  ]
  return entries.map(({ name, text }) => ({ name, text: redactSecrets(text) }))
}

export function missingProgram(name: CliName, error: string): ProgramFact {
  return { name, command: null, args: [], version: null, error }
}

const NEWLINE = 0x0a
const UTF8_CONTINUATION = 0x80

/**
 * The text of `bytes`, read from byte `offset` of a file: whole from the file's start, else from the first
 * line start inside it, or from the first whole character when no line ends inside. cutFrom is the file
 * offset the text starts at, null when the file is whole.
 */
export function tailText(bytes: Buffer, offset: number): { text: string; cutFrom: number | null } {
  if (offset === 0) return { text: bytes.toString('utf8'), cutFrom: null }
  const newline = bytes.indexOf(NEWLINE)
  const skip =
    newline !== -1 ? newline + 1 : bytes.findIndex((byte) => (byte & 0xc0) !== UTF8_CONTINUATION)
  const kept = skip === -1 ? bytes.length : skip
  return { text: bytes.subarray(kept).toString('utf8'), cutFrom: offset + kept }
}
