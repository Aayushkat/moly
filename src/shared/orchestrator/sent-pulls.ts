import { t, tEnglish } from '../../renderer/src/strings/t'
import type { PullRequest } from '../pull-requests'
import { escapeRegExp } from '../reg-exp'
import { pullNext } from './pulls'
import type { OrchestratorState, PullFix, SentGroup } from './state'

// How a pull request sent with ready-to-send tasks goes on: Moly follows GitHub's checks, sends a
// failure to the builder of the task it is traced to, and merges only when the author asks.

export type SentNext =
  | { kind: 'wait' }
  | { kind: 'passed' }
  | { kind: 'fix'; fixes: PullFix[]; remarks: number }
  // Someone else pushed to its branch, as the author fixing it by hand; Moly follows that commit.
  | { kind: 'pushed'; head: string }
  // No longer among the open pull requests: merged or closed on GitHub.
  | { kind: 'gone' }

export function sentGroupOf(state: OrchestratorState, number: number): SentGroup {
  const group = state.sent.find((sent) => sent.number === number)
  if (!group) throw new Error(t('errors.orchestrator.noSent', { number }))
  return group
}

// Pull requests sent before Moly followed them have no head and are left alone.
export function followed(group: SentGroup): boolean {
  return group.head !== '' && !group.merged
}

// What the pull request needs next, from the last read of the repository's open pull requests.
// While a builder fixes it, or it waits for the author, only GitHub moves it on.
export function sentNext(group: SentGroup, found: PullRequest | undefined, now: Date): SentNext {
  if (!found) return { kind: 'gone' }
  if (group.fix) return { kind: 'wait' }
  const next = pullNext(group, found, now)
  if (next.kind === 'pushed') return { kind: 'pushed', head: found.head }
  if (group.stop || next.kind === 'wait') return { kind: 'wait' }
  if (next.kind === 'fix') return next
  return group.passed ? { kind: 'wait' } : { kind: 'passed' }
}

// Why the pull request cannot merge now, or null once GitHub's checks passed on the commit Moly
// follows. found: it as last read among the open pull requests.
export function mergeRefusal(
  group: SentGroup,
  found: PullRequest | undefined,
  now: Date
): string | null {
  const { number } = group
  if (group.merged) return tEnglish('orchestrator.sentPull.refused.merged', { number })
  if (!followed(group)) return tEnglish('orchestrator.sentPull.refused.notFollowed', { number })
  if (group.fix) return tEnglish('orchestrator.sentPull.refused.fixing', { number })
  if (!found) return tEnglish('orchestrator.sentPull.refused.notOpen', { number })
  const next = pullNext(group, found, now)
  if (next.kind === 'merge') return null
  if (next.kind === 'fix')
    return tEnglish('orchestrator.sentPull.refused.needsFixes', {
      number,
      problems: next.fixes.map((fix) => tEnglish(`orchestrator.line.pullProblem.${fix}`)).join(', ')
    })
  return tEnglish(`orchestrator.sentPull.refused.${next.kind}`, { number })
}

// The task a fix goes to: the pull request's only task; otherwise, for failed checks alone, the
// only task whose changed files the failure names. Null when it cannot be traced to one task, and
// the author is asked.
export function blamedTask(
  tasks: readonly { id: string; files: readonly string[] }[],
  fixes: readonly PullFix[],
  failure: string
): string | null {
  if (tasks.length === 1) return tasks[0]?.id ?? null
  if (fixes.some((fix) => fix !== 'checks')) return null
  const named = tasks.filter(({ files }) => files.some((file) => names(failure, file)))
  return named.length === 1 ? (named[0]?.id ?? null) : null
}

// The text names the path, also at the end of an absolute one, and not as the start of a longer one.
function names(text: string, path: string): boolean {
  return new RegExp(`(^|[^\\w.-])${escapeRegExp(path)}(?![\\w/-]|\\.\\w)`).test(text)
}
