import { win32 } from 'node:path'
import { pathKey } from '../../shared/path-rules'

/** Upper-cased value name → raw value, as one registry key holds them. */
export type RegistryValues = ReadonlyMap<string, string>

const KEY_HEADER = /^HKEY_/
const VALUE_LINE = /^ {4}(.+?) {4}(REG_[A-Z_]+)(?: {4}(.*))?$/
const TEXT_TYPES = new Set(['REG_SZ', 'REG_EXPAND_SZ'])
// reg.exe writes redirected output in the OEM code page, so a non-ASCII value arrives with U+FFFD or '?';
// neither can be in a Windows path, so such an entry is dropped rather than guessed at.
const UNDECODED = /[\uFFFD?]/

/** The text values of one `reg.exe query <key>`; null when the output has no key header. */
export function parseRegQuery(output: string): RegistryValues | null {
  const lines = output.split(/\r?\n/)
  if (!lines.some((line) => KEY_HEADER.test(line))) return null
  const values = new Map<string, string>()
  for (const line of lines) {
    const match = VALUE_LINE.exec(line)
    if (!match || !TEXT_TYPES.has(match[2] ?? '')) continue
    values.set((match[1] ?? '').toUpperCase(), match[3] ?? '')
  }
  return values
}

/** Replaces each `%NAME%` once (not recursively); a name `lookup` does not know stays as written. */
export function expandEnvRefs(value: string, lookup: (name: string) => string | undefined): string {
  return value.replace(/%([^%]+)%/g, (ref, name: string) => lookup(name.toUpperCase()) ?? ref)
}

/**
 * The PATH Windows would give a process started now: machine Path, then user Path (Windows' own order),
 * then the entries only Moly's inherited PATH has. `%VAR%` resolves against the registry first, so a
 * variable created together with its Path entry resolves. Unresolved, undecoded, relative and
 * repeated entries go.
 */
export function mergeWindowsPath(input: {
  machine: RegistryValues | null
  user: RegistryValues | null
  inherited: string
  env: NodeJS.ProcessEnv
}): string {
  const { machine, user, inherited, env } = input
  const lookup = (name: string): string | undefined =>
    user?.get(name) ?? machine?.get(name) ?? env[name]
  const registry = [machine, user].map((values) => expandEnvRefs(values?.get('PATH') ?? '', lookup))
  const seen = new Set<string>()
  const entries: string[] = []
  for (const entry of [...registry, inherited].flatMap((path) => path.split(win32.delimiter))) {
    const trimmed = entry.trim()
    if (trimmed.includes('%') || UNDECODED.test(trimmed) || !win32.isAbsolute(trimmed)) continue
    const key = pathKey(trimmed, 'windows')
    if (seen.has(key)) continue
    seen.add(key)
    entries.push(trimmed)
  }
  return entries.join(win32.delimiter)
}
