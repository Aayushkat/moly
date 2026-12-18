import { join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { parse, stringify } from 'smol-toml'
import type { IsolationTarget } from '../../shared/isolation'
import { isRecord } from '../../shared/record'
import { t } from '../../renderer/src/strings/t'

// Grok kernel-denies these paths (read, write and rename) for its whole process and every command it
// starts, whatever the permission mode. Seatbelt matches files, not command lines, and denying the
// security tool's file does not stop it running, so the keychains it reads are denied instead, as for
// Codex; an account's folder stands for the command patterns naming its id.
export function sandboxDenyPaths(targets: IsolationTarget[], home: string): string[] {
  return [
    ...targets.flatMap((target) => (target.kind === 'command' ? [] : [target.path])),
    join(home, 'Library', 'Keychains')
  ]
}

// The file with this profile set and every other profile kept; null when it already holds it.
// Throws when the file is not TOML or its profiles are not a table.
export function withSandboxProfile(text: string, name: string, deny: string[]): string | null {
  const file = parse(text)
  const profiles = file.profiles ?? {}
  if (!isRecord(profiles)) throw new Error(t('errors.grok.sandboxProfilesNotTable'))
  // devbox reads everywhere, writes every top-level folder but /data and the virtual file systems,
  // and keeps the network (Grok's sandbox guide), so the profile mostly takes the denied paths away.
  const wanted = { extends: 'devbox', deny }
  const current = profiles[name]
  // Parsed tables have no prototype, so they are compared as plain objects.
  if (isRecord(current) && isDeepStrictEqual({ ...current }, wanted)) return null
  return stringify({ ...file, profiles: { ...profiles, [name]: wanted } })
}
