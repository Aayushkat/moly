import type { StringKey } from '../../renderer/src/strings/t'
import { MAX_SECRET_NAME_CHARS, MAX_SECRET_VALUE_CHARS } from '../../shared/project-secret-limits'
import { isRecord } from '../../shared/record'
import type { ProjectSecret } from '../../shared/types'
import { AMBIENT_AUTH_KEYS, AMBIENT_AUTH_PREFIXES } from '../env-hygiene'
import { HOME_ENV_NAMES, WINDOWS_SYSTEM_ENV } from '../env/home-env'
import { LAUNCH_ENV, SHELL_STARTUP_OVERRIDES, XDG_HOMES } from '../env/launch-env-names'

const NAME = new RegExp(`^[A-Za-z_][A-Za-z0-9_]{0,${MAX_SECRET_NAME_CHARS - 1}}$`)

// Names a session's own setup depends on. Windows reads names case-insensitively, so every
// comparison is upper-case.
const RESERVED_NAMES: ReadonlySet<string> = new Set(
  [
    'PATH',
    'NODE_OPTIONS',
    ...AMBIENT_AUTH_KEYS,
    ...HOME_ENV_NAMES.mac,
    ...HOME_ENV_NAMES.windows,
    ...WINDOWS_SYSTEM_ENV,
    ...XDG_HOMES,
    ...SHELL_STARTUP_OVERRIDES,
    ...Object.values(LAUNCH_ENV)
  ].map((name) => name.toUpperCase())
)
const RESERVED_PREFIXES = ['MOLY_', 'DYLD_', 'LD_', ...AMBIENT_AUTH_PREFIXES]

export function secretNameRefusal(name: string): StringKey | null {
  if (!NAME.test(name)) return 'projectSecrets.badName'
  const upper = name.toUpperCase()
  if (RESERVED_NAMES.has(upper) || RESERVED_PREFIXES.some((prefix) => upper.startsWith(prefix)))
    return 'projectSecrets.reservedName'
  return null
}

export function secretValueRefusal(value: string): StringKey | null {
  if (value === '') return 'projectSecrets.emptyValue'
  if (/[\r\n\0]/.test(value)) return 'projectSecrets.multilineValue'
  if (value.length > MAX_SECRET_VALUE_CHARS) return 'projectSecrets.longValue'
  return null
}

/** A list of secrets with valid names, none spelled twice in any case, each with a positive whole revision. */
export function validProjectSecrets(value: unknown): value is ProjectSecret[] {
  if (!Array.isArray(value)) return false
  const names = value.map((item) =>
    isRecord(item) &&
    typeof item['name'] === 'string' &&
    secretNameRefusal(item['name']) === null &&
    Number.isSafeInteger(item['revision']) &&
    Number(item['revision']) > 0
      ? item['name'].toUpperCase()
      : null
  )
  return names.every((name) => name !== null) && new Set(names).size === names.length
}
