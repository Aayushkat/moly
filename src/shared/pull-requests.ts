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

export const NO_PULL_REQUESTS: PullRequestsView = { repositories: {}, openers: {} }
