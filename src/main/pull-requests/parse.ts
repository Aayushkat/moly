import { z } from 'zod'
import { messageOf } from '../../shared/errors'
import type {
  CheckState,
  PullProblem,
  PullRequest,
  ReviewDecision
} from '../../shared/pull-requests'
import { stderrOf } from '../git'
import { splitLines } from '../../shared/lines'

const contextSchema = z.discriminatedUnion('__typename', [
  z.object({
    __typename: z.literal('CheckRun'),
    status: z.string(),
    conclusion: z.string().nullable()
  }),
  z.object({ __typename: z.literal('StatusContext'), state: z.string() })
])
type Context = z.infer<typeof contextSchema>

const nodeSchema = z.object({
  number: z.number().int().positive(),
  url: z.string().url(),
  updatedAt: z.string(),
  isDraft: z.boolean(),
  isCrossRepository: z.boolean(),
  headRefName: z.string(),
  headRefOid: z.string(),
  baseRefName: z.string(),
  mergeable: z.string(),
  reviewDecision: z.string().nullable(),
  author: z.object({ login: z.string() }).nullable(),
  reviewRequests: z.object({
    nodes: z.array(
      z.object({ requestedReviewer: z.object({ login: z.string().optional() }).nullable() })
    )
  }),
  reviewThreads: z.object({ nodes: z.array(z.object({ isResolved: z.boolean() })) }),
  commits: z.object({
    nodes: z.array(
      z.object({
        commit: z.object({
          statusCheckRollup: z
            .object({ contexts: z.object({ nodes: z.array(contextSchema) }) })
            .nullable()
        })
      })
    )
  })
})

const outputSchema = z.object({
  data: z.object({
    viewer: z.object({ login: z.string() }),
    repository: z.object({ pullRequests: z.object({ nodes: z.array(nodeSchema) }) })
  })
})

const FAILED_RUNS = new Set([
  'FAILURE',
  'TIMED_OUT',
  'CANCELLED',
  'ACTION_REQUIRED',
  'STARTUP_FAILURE'
])

function contextState(context: Context): Exclude<CheckState, 'none'> {
  if (context.__typename === 'StatusContext') {
    if (context.state === 'FAILURE' || context.state === 'ERROR') return 'failing'
    return context.state === 'SUCCESS' ? 'passing' : 'running'
  }
  if (context.status !== 'COMPLETED') return 'running'
  return FAILED_RUNS.has(context.conclusion ?? '') ? 'failing' : 'passing'
}

function checksOf(contexts: Context[]): PullRequest['checks'] {
  const states = contexts.map(contextState)
  const failed = states.filter((state) => state === 'failing').length
  if (failed > 0) return { state: 'failing', failed }
  if (states.includes('running')) return { state: 'running', failed: 0 }
  return { state: states.length > 0 ? 'passing' : 'none', failed: 0 }
}

const REVIEW: Record<string, ReviewDecision> = {
  APPROVED: 'approved',
  CHANGES_REQUESTED: 'changes-requested',
  REVIEW_REQUIRED: 'required'
}

export function parsePulls(stdout: string): { viewer: string; pulls: PullRequest[] } {
  const { data } = outputSchema.parse(JSON.parse(stdout))
  return {
    viewer: data.viewer.login,
    pulls: data.repository.pullRequests.nodes
      .filter((node) => !node.isCrossRepository)
      .map((node) => ({
        number: node.number,
        url: node.url,
        branch: node.headRefName,
        base: node.baseRefName,
        head: node.headRefOid,
        author: node.author?.login ?? '',
        draft: node.isDraft,
        updatedAt: node.updatedAt,
        checks: checksOf(
          node.commits.nodes.flatMap(({ commit }) => commit.statusCheckRollup?.contexts.nodes ?? [])
        ),
        review: REVIEW[node.reviewDecision ?? ''] ?? null,
        conflict: node.mergeable === 'CONFLICTING',
        unresolved: node.reviewThreads.nodes.filter(({ isResolved }) => !isResolved).length,
        reviewers: node.reviewRequests.nodes.flatMap(
          ({ requestedReviewer }) => requestedReviewer?.login ?? []
        )
      }))
  }
}

export function pullProblem(error: unknown): { problem: PullProblem; detail: string | null } {
  if (error instanceof Error && 'code' in error && error.code === 'ENOENT')
    return { problem: 'ghMissing', detail: null }
  const stderr = stderrOf(error)
  if (/HTTP 401|bad credentials|gh auth login/i.test(stderr))
    return { problem: 'signedOut', detail: null }
  return { problem: 'failed', detail: ghFailureLine(error) }
}

// What gh said went wrong: its first line on stderr.
export function ghFailureLine(error: unknown): string {
  const line = splitLines(stderrOf(error)).find((text) => text.trim())
  return line?.trim() ?? messageOf(error)
}
