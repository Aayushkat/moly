import type { Platform } from '../../shared/platform'
import { codexAuthStoreArgs } from '../codex/auth-store'
import { envValue, variableMissing, type GuardEnv, type Refusal } from './guard-env'

// codex-acp starts its app-server through the Codex wrapper (CODEX_PATH). The profile name must
// match MODE_FOR_POLICY.codex.full in src/main/agents/adapters.ts. The app-server's approval policy
// reaches only permission-profile modes: the standard modes send their own on every turn.
// Codex refuses [permissions] profiles without default_permissions. A login shell would rebuild
// PATH from the user's profile, ahead of the shims.
// CODEX_CONFIG holds Moly's MCP servers with their credentials (src/main/launch.ts). codex-acp has
// read it and sends it over stdio as each thread's config; the wrapper's launcher drops it, which
// keeps the credentials out of the app-server's env and so out of shell commands and the code-mode
// host. No mcp_servers.* flag goes here: a thread's mcp_servers table replaces the -c one.
// The profile's filesystem table is one -c flag, since a second would replace the first. Both
// variables hold TOML table entries. MOLY_CODEX_CREDENTIAL_DENY (src/main/agents/codex-deny.ts):
// the files behind the system's credential stores, and Moly's vault on Windows. MOLY_CODEX_GIT_WRITES
// (src/main/launch.ts): the task's own git paths outside the worktree, so a commit works. Only
// Full access uses this profile; in the other modes codex-acp sends its own sandbox policy.
// Electron cannot start under this sandbox: Codex's seatbelt policy denies every Mach lookup but a
// short list, so AppKit's application registration (HIServices _RegisterApplication, called from
// NSApplication init) aborts with SIGABRT. Codex 0.165 has no profile key that allows more Mach
// services, so e2e specs that launch the app run in Claude sessions and the batch run instead.
// The guard policy runs Electron in Node mode, which never registers with AppKit.
export function codexAppServerFlags(env: GuardEnv, platform: Platform): string[] | Refusal {
  const credentialDeny = envValue(env, 'MOLY_CODEX_CREDENTIAL_DENY')
  if (credentialDeny === '') return variableMissing('MOLY_CODEX_CREDENTIAL_DENY')
  const gitWrites = envValue(env, 'MOLY_CODEX_GIT_WRITES')
  const filesystem = gitWrites === '' ? credentialDeny : `${credentialDeny},${gitWrites}`
  return [
    'permissions.moly-full-access.extends=":workspace"',
    'permissions.moly-full-access.network.enabled=true',
    `permissions.moly-full-access.filesystem={${filesystem}}`,
    'default_permissions=":workspace"',
    'approval_policy="never"',
    'allow_login_shell=false'
  ]
    .flatMap((flag) => ['-c', flag])
    .concat(codexAuthStoreArgs(platform))
}
