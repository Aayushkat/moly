import { isLiveSession } from '../../shared/sessions'
import type { PullProblem, PullRequest, PullRequestsView } from '../../shared/pull-requests'
import type { AppState, Session } from '../../shared/types'
import type { SpaceTagData } from './board-model'
import { plural, tEnglish, t } from './strings/t'

export type WorktreePull =
  | { kind: 'open'; pull: PullRequest; viewer: string }
  | { kind: 'failed'; problem: PullProblem; detail: string | null }

export type FixReason = 'conflict' | 'changes' | 'checks'

export type PullWait = { kind: 'review' } | { kind: 'fix'; reasons: readonly FixReason[] }

export type FixAgent = { kind: 'ready'; session: Session } | { kind: 'none' } | { kind: 'paused' }

export interface PullRow {
  key: string
  space: SpaceTagData
  taskId: string
  title: string
  pull: PullRequest
  wait: PullWait
  since: string
}

export interface BoardPulls {
  rows: PullRow[]
  // By task id.
  worktrees: Record<string, WorktreePull>
}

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

function sameLogin(a: string, b: string): boolean {
  return a.toLowerCase() === b.toLowerCase()
}

// The viewer is the space's GitHub account, which is also the one its agents open pull requests
// with, so a pull request by the viewer is the author's own.
export function pullWait(pull: PullRequest, viewer: string): PullWait | null {
  if (pull.draft) return null
  if (!sameLogin(pull.author, viewer))
    return pull.reviewers.some((login) => sameLogin(login, viewer)) ? { kind: 'review' } : null
  const reasons: FixReason[] = []
  if (pull.conflict) reasons.push('conflict')
  if (pull.review === 'changes-requested') reasons.push('changes')
  if (pull.checks.state === 'failing') reasons.push('checks')
  if (reasons.length > 0) return { kind: 'fix', reasons }
  // GitHub never requests a review from a pull request's author, so these reviewers are others.
  return pull.checks.state === 'running' || pull.review === 'required' || pull.reviewers.length > 0
    ? null
    : { kind: 'review' }
}

function checksText(pull: PullRequest): string | null {
  switch (pull.checks.state) {
    case 'running':
      return t('pullRequests.checksRunning')
    case 'passing':
      return t('pullRequests.checksPassed')
    case 'failing':
      return plural('pullRequests.checksFailed', pull.checks.failed)
    case 'none':
      return null
  }
}

function commentsText(pull: PullRequest): string | null {
  return pull.unresolved > 0 ? plural('pullRequests.comments', pull.unresolved) : null
}

const REVIEW_TEXT = {
  approved: 'pullRequests.approved',
  'changes-requested': 'pullRequests.changesRequested',
  required: 'pullRequests.reviewRequired'
} as const

function joined(parts: (string | null)[]): string {
  return parts.filter((part) => part !== null).join(' · ')
}

export function pullHeadline(pull: PullRequest): string {
  return joined([
    checksText(pull),
    pull.conflict ? t('pullRequests.clashes', { base: pull.base }) : null,
    pull.review ? t(REVIEW_TEXT[pull.review]) : null,
    commentsText(pull)
  ])
}

export function problemLine(problem: PullProblem): string {
  return t(`pullRequests.${problem}`)
}

export function pullRowLine(pull: PullRequest, wait: PullWait): string {
  if (wait.kind === 'review') return joined([t('pullRequests.waitingForReview'), checksText(pull)])
  return joined([
    wait.reasons.includes('conflict') ? t('pullRequests.cantMerge', { base: pull.base }) : null,
    wait.reasons.includes('changes') ? t('pullRequests.changesAsked') : null,
    wait.reasons.includes('changes') ? commentsText(pull) : null,
    wait.reasons.includes('checks') ? checksText(pull) : null
  ])
}

// Helpers take the fix only when they opened the pull request themselves.
export function fixAgent(
  sessions: readonly Session[],
  taskId: string,
  opener: string | undefined
): FixAgent {
  const live = sessions.filter((session) => session.taskId === taskId && isLiveSession(session))
  const candidates = live.filter(
    (session) => session.id === opener || session.spawnedBySessionId === null
  )
  if (candidates.length === 0) return { kind: 'none' }
  const ready = candidates.filter((session) => session.pausedUntil === null)
  const chosen =
    ready.find((session) => session.id === opener) ??
    ready
      .filter((session) => session.spawnedBySessionId === null)
      .reduce<Session | null>(
        (latest, session) =>
          latest && latest.lastActiveAt >= session.lastActiveAt ? latest : session,
        null
      )
  return chosen ? { kind: 'ready', session: chosen } : { kind: 'paused' }
}

const PULL_KEY = /^pr:(.+)#(\d+)@/

export function pullKey(projectId: string, pull: PullRequest, wait: PullWait): string {
  const state = wait.kind === 'fix' ? wait.reasons.join('+') : 'review'
  return `pr:${projectId}#${pull.number}@${pull.head}/${state}`
}

// Hidden pull requests that are no longer open, and older states of the one being hidden, are
// dropped on the way; those of a repository that could not be read are kept.
export function hidePull(hidden: readonly string[], key: string, view: PullRequestsView): string[] {
  const [, projectId, number] = PULL_KEY.exec(key) ?? []
  const kept = hidden.filter((item) => {
    const match = PULL_KEY.exec(item)
    if (!match) return true
    const [, itemProject = '', itemNumber] = match
    if (itemProject === projectId && itemNumber === number) return false
    const repository = view.repositories[itemProject]
    return (
      repository?.kind !== 'read' ||
      repository.pulls.some((pull) => String(pull.number) === itemNumber)
    )
  })
  return [...kept, key]
}

export function isPullKey(key: string): boolean {
  return PULL_KEY.test(key)
}

export function fixPrompt(pull: PullRequest, reasons: readonly FixReason[]): string {
  const problems = reasons.map((reason) =>
    reason === 'conflict'
      ? tEnglish('prompts.fixPullConflict', { base: pull.base })
      : reason === 'changes'
        ? tEnglish('prompts.fixPullChanges', { number: pull.number })
        : tEnglish('prompts.fixPullChecks', { number: pull.number })
  )
  return tEnglish('prompts.fixPull', {
    number: pull.number,
    url: pull.url,
    problems: problems.join('\n')
  })
}

export function boardPulls(
  state: AppState,
  view: PullRequestsView,
  hidden: readonly string[]
): BoardPulls {
  const pulls: BoardPulls = { rows: [], worktrees: {} }
  const hiddenKeys = new Set(hidden)
  for (const task of state.tasks) {
    const project = state.projects.find(({ id }) => id === task.projectId)
    const owner = state.spaces.find(({ id }) => id === project?.spaceId)
    const worktree = project && worktreePull(view, project.id, task.branch)
    if (!owner || !worktree) continue
    pulls.worktrees[task.id] = worktree
    const wait = worktree.kind === 'open' ? pullWait(worktree.pull, worktree.viewer) : null
    // The orchestrator fixes and merges the pull requests of tasks it leads; one it cannot carry
    // on with reaches the author as its stuck task.
    if (worktree.kind !== 'open' || !wait || task.builderSessionId !== undefined) continue
    const key = pullKey(task.projectId, worktree.pull, wait)
    if (hiddenKeys.has(key)) continue
    pulls.rows.push({
      key,
      space: { id: owner.id, name: owner.name, color: owner.color, icon: owner.icon },
      taskId: task.id,
      title: task.title,
      pull: worktree.pull,
      wait,
      since: worktree.pull.updatedAt
    })
  }
  return pulls
}
