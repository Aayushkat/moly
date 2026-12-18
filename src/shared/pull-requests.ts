export type CheckState = 'none' | 'running' | 'passing' | 'failing'

export type ReviewDecision = 'approved' | 'changes-requested' | 'required' | null

export interface PullRequest {
  number: number
  url: string
  branch: string
  base: string
  head: string
  author: string
  draft: boolean
  updatedAt: string
  checks: { state: CheckState; failed: number }
  review: ReviewDecision
  conflict: boolean
  unresolved: number
  reviewers: string[]
}

export type PullProblem = 'ghMissing' | 'signedOut' | 'notGithub' | 'failed'

export type RepositoryPulls =
  | { kind: 'read'; viewer: string; pulls: PullRequest[] }
  | { kind: 'failed'; problem: PullProblem; detail: string | null }

export interface PullRequestsView {
  // By project; a project whose repository has no remote has no entry.
  repositories: Record<string, RepositoryPulls>
  // The session that ran gh pr create in a task, by task id, while Moly runs.
  openers: Record<string, string>
}

export interface PullsSnapshot {
  view: PullRequestsView
  // Projects whose pull requests were read at least once since Moly started.
  read: ReadonlySet<string>
}

export const NO_PULL_REQUESTS: PullRequestsView = { repositories: {}, openers: {} }

export type WorktreePull =
  | { kind: 'open'; pull: PullRequest; viewer: string }
  | { kind: 'failed'; problem: PullProblem; detail: string | null }

// Null while the repository was never read or has no GitHub remote.
export function worktreePull(
  view: PullRequestsView,
  projectId: string,
  branch: string
): WorktreePull | null {
  const repository = view.repositories[projectId]
  if (!repository) return null
  if (repository.kind === 'failed') return repository
  const pull = repository.pulls.find((candidate) => candidate.branch === branch)
  return pull ? { kind: 'open', pull, viewer: repository.viewer } : null
}
