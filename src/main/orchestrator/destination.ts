import { homedir } from 'node:os'
import { byId } from '../../shared/by-id'
import { githubRepo } from '../../shared/github-remote'
import { withTilde } from '../../shared/home-path'
import { workDestination, type WorkDestination } from '../../shared/orchestrator/destination'
import { resolveIdentity } from '../../shared/overrides'
import type { AppState } from '../../shared/types'
import { cleanAmbientEnv } from '../env-hygiene'
import { gitDeps, type GitDeps } from '../git-env'
import { originUrl } from '../git'
import { platform } from '../platform'

// An account counts only while gh can sign in with it, as sending to GitHub needs; an account id
// left behind by a removed account counts as none.
export async function readWorkDestination(
  state: AppState,
  projectId: string,
  shellEnv: NodeJS.ProcessEnv,
  ghToken: GitDeps['ghToken'] = gitDeps({ baseEnv: shellEnv }).ghToken
): Promise<WorkDestination> {
  const project = byId(state.projects, projectId, 'project')
  const origin = await originUrl(project.repoPath, cleanAmbientEnv(shellEnv))
  const { githubAccountId } = resolveIdentity(byId(state.spaces, project.spaceId, 'space'), project)
  const github = state.githubAccounts.find(({ id }) => id === githubAccountId)
  const signedIn =
    github !== undefined &&
    origin !== null &&
    githubRepo(origin) !== null &&
    (await ghToken(github.ghConfigDir, github.login)) !== null
  return workDestination({
    origin,
    account: signedIn ? github.login : null,
    folder: withTilde(project.repoPath, homedir(), platform)
  })
}
