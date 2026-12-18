import { runFile } from '../process/spawn'
import { cliArgv, type CliCommand } from '../agents/cli-command'
import { messageOf } from '../../shared/errors'
import type { RepositoryPulls } from '../../shared/pull-requests'
import { t } from '../../renderer/src/strings/t'
import { GithubSignedOut } from '../git-env'
import { isGithubRemote } from '../../shared/github-remote'
import { GH_EXEC, hasGhToken, remoteUrls } from '../tickets/github'
import { parsePulls, pullProblem } from './parse'

export interface PullReaderDeps {
  remotes: (repoPath: string) => Promise<string>
  gh: () => Promise<CliCommand | null>
  gitEnv: (projectId: string) => Promise<NodeJS.ProcessEnv>
  run: typeof runGh
}

const QUERY = `query($owner: String!, $repo: String!) {
  viewer { login }
  repository(owner: $owner, name: $repo) {
    pullRequests(states: OPEN, first: 100, orderBy: { field: UPDATED_AT, direction: DESC }) {
      nodes {
        number url updatedAt isDraft isCrossRepository headRefName headRefOid baseRefName
        mergeable reviewDecision
        author { login }
        reviewRequests(first: 20) { nodes { requestedReviewer { ... on User { login } } } }
        reviewThreads(first: 100) { nodes { isResolved } }
        commits(last: 1) { nodes { commit { statusCheckRollup { contexts(first: 100) { nodes {
          __typename
          ... on CheckRun { status conclusion }
          ... on StatusContext { state }
        } } } } } }
      }
    }
  }
}`

// gh fills {owner} and {repo} from the repository it runs in.
const ARGS = ['api', 'graphql', '-F', 'owner={owner}', '-F', 'repo={repo}', '-f', `query=${QUERY}`]

export async function runGh(
  gh: CliCommand,
  args: string[],
  o: { cwd: string; env: NodeJS.ProcessEnv }
): Promise<string> {
  return (await runFile(...cliArgv(gh, args), { ...o, ...GH_EXEC })).stdout
}

function failed(problem: 'ghMissing' | 'signedOut' | 'notGithub'): RepositoryPulls {
  return { kind: 'failed', problem, detail: null }
}

// Null for a repository with no remote, which can have no pull request.
export async function readRepositoryPulls(
  project: { id: string; repoPath: string },
  d: PullReaderDeps
): Promise<RepositoryPulls | null> {
  let gh: CliCommand | null
  let env: NodeJS.ProcessEnv
  try {
    const remotes = remoteUrls(await d.remotes(project.repoPath))
    if (remotes.length === 0) return null
    if (!remotes.some(isGithubRemote)) return failed('notGithub')
    gh = await d.gh()
    if (gh === null) return failed('ghMissing')
    env = await d.gitEnv(project.id)
  } catch (error) {
    if (error instanceof GithubSignedOut) return failed('signedOut')
    return { kind: 'failed', problem: 'failed', detail: messageOf(error) }
  }
  if (!hasGhToken(env)) return failed('signedOut')
  let stdout: string
  try {
    stdout = await d.run(gh, ARGS, { cwd: project.repoPath, env })
  } catch (error) {
    return { kind: 'failed', ...pullProblem(error) }
  }
  try {
    return { kind: 'read', ...parsePulls(stdout) }
  } catch {
    return { kind: 'failed', problem: 'failed', detail: t('pullRequests.unreadable') }
  }
}
