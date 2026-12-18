import { t } from '../../renderer/src/strings/t'
import type { LidValues, PowerSource } from '../../shared/types'
import { codeOf, exitStatus } from '../errno'
import { runFileSync } from '../process/spawn'

export const POWER_SOURCES: readonly PowerSource[] = ['ac', 'dc']

/** Runs powercfg with these arguments and returns what it printed; throws when it fails. */
export type Powercfg = (args: readonly string[]) => string

// By full path, so no powercfg.exe on Path or in the working folder runs in its place. Run as Moly
// itself: a change Windows only allows an administrator is a refusal, never an elevation prompt.
const POWERCFG = 'C:\\Windows\\System32\\powercfg.exe'

/** Runs `program` with `leading` before powercfg's arguments. Synchronous so a restore can finish on Quit, before Moly exits. */
export function powercfgCommand(program: string, leading: readonly string[] = []): Powercfg {
  return (args) => {
    try {
      return runFileSync(program, [...leading, ...args], { timeout: 10_000 })
    } catch (error) {
      const code = String(exitStatus(error) ?? codeOf(error))
      throw new Error(t('errors.lidCommandFailed', { code }), { cause: error })
    }
  }
}

export const systemPowercfg = powercfgCommand(POWERCFG)

export const GUID_PATTERN = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'

// powercfg prints its labels in the Windows display language, so only GUIDs and 0x numbers are read.
const GUID = new RegExp(GUID_PATTERN, 'gi')
// The current AC and DC indexes, in that order, are the only lines that end in a 0x number.
const CURRENT_INDEX = /0x([0-9a-f]{8})\s*$/gim

function unreadable(): Error {
  return new Error(t('errors.lidOutputUnreadable'))
}

function parseSchemes(output: string): string[] {
  return (output.match(GUID) ?? []).map((scheme) => scheme.toLowerCase())
}

// The scheme's GUID comes before its name, which may be anything.
function parseActiveScheme(output: string): string {
  const [scheme] = parseSchemes(output)
  if (scheme === undefined) throw unreadable()
  return scheme
}

export function parseLidValues(output: string): LidValues {
  const [ac, dc, ...rest] = [...output.matchAll(CURRENT_INDEX)].map((match) =>
    Number.parseInt(match[1] ?? '', 16)
  )
  if (ac === undefined || dc === undefined || rest.length > 0) throw unreadable()
  return { ac, dc }
}

const LID_ACTION = ['SUB_BUTTONS', 'LIDACTION'] as const
const WRITE_FLAG: Record<PowerSource, string> = { ac: '/setacvalueindex', dc: '/setdcvalueindex' }

export function readActiveScheme(run: Powercfg): string {
  return parseActiveScheme(run(['/getactivescheme']))
}

export function readSchemes(run: Powercfg): string[] {
  return parseSchemes(run(['/list']))
}

export function readLid(run: Powercfg, scheme: string): LidValues {
  return parseLidValues(run(['/q', scheme, ...LID_ACTION]))
}

/** Writes the values into the scheme, then applies it again when it is the active one. */
export function writeLid(
  run: Powercfg,
  scheme: string,
  values: Partial<LidValues>,
  active: boolean
): void {
  const writes = POWER_SOURCES.flatMap((source) => {
    const value = values[source]
    return value === undefined ? [] : [[WRITE_FLAG[source], scheme, ...LID_ACTION, String(value)]]
  })
  for (const args of writes) run(args)
  if (active && writes.length > 0) run(['/setactive', scheme])
}
