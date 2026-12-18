import { tEnglish } from '../../renderer/src/strings/t'
import type { PullsSnapshot } from '../../shared/pull-requests'
import type { AppState } from '../../shared/types'
import type { CallerContext } from './molylab-mcp'
import { worktreeRow, type Overview, type OverviewLive } from './overview'

type Reference = { kind: 'ticket' | 'issue' | 'pull'; value: string }

function parseRef(ref: string): Reference | null {
  const text = ref.trim()
  if (/^[a-z][a-z0-9]*-\d+$/i.test(text)) return { kind: 'ticket', value: text.toUpperCase() }
  let url: URL
  try {
    url = new URL(text)
  } catch {
    return null
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null
  if (url.hostname === 'linear.app') {
    const key = /^\/[^/]+\/issue\/([a-z][a-z0-9]*-\d+)(?:\/|$)/i.exec(url.pathname)?.[1]
    return key ? { kind: 'ticket', value: key.toUpperCase() } : null
  }
  if (url.hostname !== 'github.com') return null
  const match = /^\/([^/]+)\/([^/]+)\/(issues|pull)\/(\d+)(?:\/.*)?$/i.exec(url.pathname)
  if (!match) return null
  return {
    kind: match[3].toLowerCase() === 'pull' ? 'pull' : 'issue',
    value: `${match[1]}/${match[2]}/${match[3]}/${match[4]}`.toLowerCase()
  }
}

export function findByRef(
  state: AppState,
  live: OverviewLive,
  pulls: PullsSnapshot,
  ctx: CallerContext,
  ref: string
): Overview & { message?: string } {
  const reference = parseRef(ref)
  const projects = new Set(
    state.projects.filter(({ spaceId }) => spaceId === ctx.spaceId).map(({ id }) => id)
  )
  const worktrees = state.tasks
    .filter((task) => {
      if (!reference || !projects.has(task.projectId)) return false
      if (reference.kind === 'ticket')
        return (
          task.ticket?.provider === 'linear' && task.ticket.id.toUpperCase() === reference.value
        )
      if (reference.kind === 'issue') {
        return (
          task.ticket?.provider === 'github' && parseRef(task.ticket.url)?.value === reference.value
        )
      }
      const repository = pulls.view.repositories[task.projectId]
      return (
        repository?.kind === 'read' &&
        repository.pulls.some(
          (pull) => pull.branch === task.branch && parseRef(pull.url)?.value === reference.value
        )
      )
    })
    .map((task) => worktreeRow(state, live, pulls, ctx, task))
  const incomplete =
    reference?.kind === 'pull' &&
    state.tasks.some(
      ({ projectId }) =>
        projects.has(projectId) &&
        (!pulls.read.has(projectId) || pulls.view.repositories[projectId]?.kind === 'failed')
    )
  if (incomplete) return { worktrees, message: tEnglish('comms.findByRef.incomplete') }
  return worktrees.length
    ? { worktrees }
    : { worktrees, message: tEnglish('comms.findByRef.notFound') }
}
