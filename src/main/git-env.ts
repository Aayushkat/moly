import { existsSync } from 'node:fs'
import { resolveIdentity } from '../shared/overrides'
import type { AppState, GithubAccount, SpaceIdentity } from '../shared/types'
import { t } from '../renderer/src/strings/t'
import { ghAuthToken } from './accounts/cli'
import { requireGh } from './agents/adapters'
import type { CliCommand } from './agents/cli-command'
import { resolveShellEnv } from './agents/shell-path'
import { byId } from '../shared/by-id'
import type { Platform } from '../shared/platform'
import { cleanAmbientEnv } from './env-hygiene'
import { LAUNCH_ENV } from './env/launch-env-names'
import { platform } from './platform'
import { shellQuote, shPath } from './shell-quote'

export class GithubSignedOut extends Error {}

export interface ProjectIdentity {
  identity: SpaceIdentity
  github: GithubAccount | null
}

// The account travels with its credentials, so a GitHub identity without them cannot be built.
export type GitInputs =
  { github: null } | { github: GithubAccount; gh: CliCommand; ghToken: string }

export interface GitDeps {
  baseEnv: NodeJS.ProcessEnv
  // Called only for a space with a GitHub account.
  gh: () => Promise<CliCommand>
  ghToken: (ghConfigDir: string, login: string) => Promise<string | null>
  exists: (p: string) => boolean
}

const GITHUB_HELPER_KEY = 'credential.https://github.com.helper'
// author.* and committer.* outrank user.* when git builds a commit's identity.
const COMMIT_IDENTITY_SCOPES = ['user', 'author', 'committer']

export function gitDeps(deps: Partial<GitDeps>): GitDeps {
  const baseEnv = deps.baseEnv ?? process.env
  let found: Promise<CliCommand> | undefined
  const gh = deps.gh ?? (() => (found ??= requireGh(baseEnv['PATH'] ?? '')))
  return {
    baseEnv,
    gh,
    ghToken: deps.ghToken ?? (async (dir, login) => ghAuthToken(await gh(), dir, login, baseEnv)),
    exists: deps.exists ?? existsSync
  }
}

// An id with no account behind it fails instead of falling back to gh's active login.
export function projectIdentity(state: AppState, projectId: string): ProjectIdentity {
  const project = byId(state.projects, projectId, 'project')
  const identity = resolveIdentity(byId(state.spaces, project.spaceId, 'space'), project)
  const id = identity.githubAccountId
  if (id === null) return { identity, github: null }
  const github = state.githubAccounts.find((candidate) => candidate.id === id)
  if (!github) throw new Error(t('errors.identity.githubAccountUnknown', { id }))
  return { identity, github }
}

function sshConfigQuote(value: string): string {
  return `"${value.replace(/[\\"]/g, '\\$&').replaceAll('%', '%%')}"`
}

// Commit identity and credentials travel only as GIT_CONFIG_* entries, so no git config file is
// ever written.
export function gitIdentityEnv(
  baseEnv: NodeJS.ProcessEnv,
  identity: SpaceIdentity,
  git: GitInputs,
  on: Platform = platform
): NodeJS.ProcessEnv {
  const env = cleanAmbientEnv(baseEnv)
  // Task worktrees sit deep under the home; without it git fails on paths past 260 characters.
  const entries: [string, string][] = on === 'windows' ? [['core.longpaths', 'true']] : []
  for (const scope of COMMIT_IDENTITY_SCOPES) {
    if (identity.commitName) entries.push([`${scope}.name`, identity.commitName])
    if (identity.commitEmail) entries.push([`${scope}.email`, identity.commitEmail])
  }
  if (identity.sshKeyPath) {
    const keyPath = sshConfigQuote(shPath(identity.sshKeyPath, on))
    const identityFile = shellQuote(`IdentityFile=${keyPath}`)
    // IdentitiesOnly would still offer the IdentityFile entries of a matching Host block, so
    // -F /dev/null skips the user's ssh config whole: aliases, proxies and known_hosts options too.
    // -o IdentityFile, not -i: ssh drops an unreadable -i path and tries the default keys instead.
    // Keep the agent available, but allow only the space key to sign through it.
    const sshCommand = `ssh -F /dev/null -o ${identityFile} -o IdentitiesOnly=yes`
    entries.push(['core.sshCommand', sshCommand])
  }
  // An empty value resets the helpers git read from system and global config, such as osxkeychain.
  entries.push([GITHUB_HELPER_KEY, ''])
  if (git.github !== null) {
    env['GH_CONFIG_DIR'] = git.github.ghConfigDir
    env['GH_TOKEN'] = git.ghToken
    env[LAUNCH_ENV.ghPromptDisabled] = '1'
    const gh = [git.gh.command, ...git.gh.args]
      .map((part) => shellQuote(shPath(part, on)))
      .join(' ')
    entries.push([GITHUB_HELPER_KEY, `!${gh} auth git-credential`])
  }
  env['GIT_CONFIG_COUNT'] = String(entries.length)
  entries.forEach(([key, value], index) => {
    env[`GIT_CONFIG_KEY_${index}`] = key
    env[`GIT_CONFIG_VALUE_${index}`] = value
  })
  return env
}

export async function resolveGitInputs(
  { identity, github }: ProjectIdentity,
  deps: Partial<GitDeps> = {}
): Promise<GitInputs> {
  const { exists, gh, ghToken } = gitDeps(deps)
  if (identity.sshKeyPath?.includes('${')) {
    throw new Error(t('errors.identity.sshKeyExpansionUnsupported'))
  }
  if (identity.sshKeyPath && !exists(identity.sshKeyPath)) {
    throw new Error(t('errors.identity.sshKeyMissing', { path: identity.sshKeyPath }))
  }
  if (github === null) return { github: null }
  const cli = await gh()
  const token = await ghToken(github.ghConfigDir, github.login)
  if (token === null)
    throw new GithubSignedOut(t('errors.githubSignedOut', { login: github.login }))
  return { github, gh: cli, ghToken: token }
}

// The login shell's env by default, so app-owned git and gh find the user's tools when the app
// starts from Finder.
export async function projectGitEnv(
  state: AppState,
  projectId: string,
  deps: Partial<GitDeps> = {}
): Promise<NodeJS.ProcessEnv> {
  const baseEnv = deps.baseEnv ?? (await resolveShellEnv())
  const resolved = projectIdentity(state, projectId)
  const git = await resolveGitInputs(resolved, { ...deps, baseEnv })
  return gitIdentityEnv(baseEnv, resolved.identity, git)
}
