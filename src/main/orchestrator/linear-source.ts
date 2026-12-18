import { z } from 'zod'
import type { AppState } from '../../shared/types'
import {
  statusFor,
  type LinearIssue,
  type LinearState,
  type LinearStage
} from '../../shared/orchestrator/linear-work'
import { t, tEnglish } from '../../renderer/src/strings/t'
import { messageOf } from '../../shared/errors'
import { readSecret } from '../secrets/owned'
import {
  LinearKeyRejected,
  LinearUnavailable,
  linearClient,
  type LinearClient
} from '../linear/api'
import { addComment } from '../linear/changes'
import { issueRef } from '../linear/issues'
import { linearAccountFor, withProjectLinearCredential } from '../tickets/tickets'

const DEADLINE_MS = 20_000
const FIRST = 50

export interface LinearWorkSource {
  // Null when the project's space has no Linear connection.
  readyIssues(projectId: string, label: string): Promise<LinearIssue[] | null>
  // The status of each ticket Linear knows among ids; null when the project's space has no Linear connection.
  ticketStates(projectId: string, ids: readonly string[]): Promise<Map<string, LinearState> | null>
  // commentBody, when given, is left instead of the stage's own comment.
  moveIssue(
    projectId: string,
    issueId: string,
    stage: LinearStage,
    title: string,
    commentBody?: string
  ): Promise<void>
}

export interface LinearSourceDeps {
  state: () => AppState
  readSecret?: typeof readSecret
  fetchImpl?: typeof fetch
  endpoint?: string
}

const status = z.object({ name: z.string(), type: z.string() })
const stateNode = status.extend({ id: z.string() })
const child = z.object({
  identifier: z.string(),
  title: z.string(),
  url: z.string(),
  state: status
})
const readyPage = z.object({
  issues: z.object({
    nodes: z.array(child.extend({ children: z.object({ nodes: z.array(child) }) }))
  })
})
const statesPage = z.object({
  issues: z.object({ nodes: z.array(z.object({ identifier: z.string(), state: status })) })
})
const moved = z.object({ issueUpdate: z.object({ success: z.boolean() }) })
const teamStates = z.object({
  issue: z.object({ team: z.object({ states: z.object({ nodes: z.array(stateNode) }) }) })
})

// Linear's page limit.
const FIRST_MAX = 250
const TICKET_ID = /^[A-Za-z][A-Za-z0-9]*-\d+$/
const CHILD_FIELDS = 'identifier title url state { name type }'
const READY_QUERY = `query ReadyIssues($filter: IssueFilter, $first: Int!) {
  issues(filter: $filter, first: $first, orderBy: updatedAt) {
    nodes { ${CHILD_FIELDS} children(first: ${FIRST}) { nodes { ${CHILD_FIELDS} } } }
  }
}`
const STATES_OF_QUERY = `query TicketStates($filter: IssueFilter, $first: Int!) {
  issues(filter: $filter, first: $first) { nodes { identifier state { name type } } }
}`
const MOVE_MUTATION = `mutation MoveIssue($id: String!, $stateId: String!) {
  issueUpdate(id: $id, input: { stateId: $stateId }) { success }
}`
const STATES_QUERY = `query TeamStates($id: String!) {
  issue(id: $id) { team { states(first: ${FIRST}) { nodes { id name type } } } }
}`

const asChild = (node: z.output<typeof child>): LinearIssue['children'][number] => ({
  id: node.identifier,
  title: node.title,
  url: node.url,
  status: node.state
})

// One filter for every id: a ticket is its team's key and its number.
function ticketsFilter(ids: readonly string[]): Record<string, unknown> {
  const numbers = new Map<string, number[]>()
  for (const id of ids) {
    const [team, number] = id.split('-')
    numbers.set(team, [...(numbers.get(team) ?? []), Number(number)])
  }
  return {
    or: [...numbers].map(([team, list]) => ({
      team: { key: { eq: team } },
      number: { in: list }
    }))
  }
}

export function linearSource(d: LinearSourceDeps): LinearWorkSource {
  const withClient = <T>(
    projectId: string,
    run: (client: LinearClient) => Promise<T>
  ): Promise<T> =>
    withProjectLinearCredential(d.state(), projectId, d.readSecret, (key) =>
      run(
        linearClient(key, {
          endpoint: d.endpoint,
          fetchImpl: d.fetchImpl,
          signal: AbortSignal.timeout(DEADLINE_MS)
        })
      )
    )
  return {
    async readyIssues(projectId, label) {
      if (!linearAccountFor(d.state(), projectId)) return null
      const filter = {
        labels: { some: { name: { eqIgnoreCase: label } } },
        state: { type: { nin: ['completed', 'canceled'] } }
      }
      const { issues } = await withClient(projectId, (client) =>
        client(READY_QUERY, { filter, first: FIRST }, readyPage)
      )
      return issues.nodes.map((node) => ({
        ...asChild(node),
        children: node.children.nodes.map(asChild)
      }))
    },
    async ticketStates(projectId, ids) {
      if (!linearAccountFor(d.state(), projectId)) return null
      const known = ids.filter((id) => TICKET_ID.test(id)).slice(0, FIRST_MAX)
      if (known.length === 0) return new Map()
      const { issues } = await withClient(projectId, (client) =>
        client(STATES_OF_QUERY, { filter: ticketsFilter(known), first: known.length }, statesPage)
      )
      return new Map(issues.nodes.map((node) => [node.identifier, node.state]))
    },
    moveIssue(projectId, issueId, stage, title, commentBody) {
      return withClient(projectId, async (client) => {
        const ref = issueRef(issueId)
        const { issue } = await client(STATES_QUERY, { id: ref }, teamStates)
        const next = statusFor(stage, issue.team.states.nodes)
        if (next) {
          const { issueUpdate } = await client(MOVE_MUTATION, { id: ref, stateId: next.id }, moved)
          if (!issueUpdate.success)
            throw new Error(t('orchestrator.linear.notMoved', { id: issueId }))
        }
        await addComment(
          client,
          {
            issue: ref,
            body: commentBody ?? tEnglish(`orchestrator.linear.comment.${stage}`, { title })
          },
          { worktree: '', signal: AbortSignal.timeout(DEADLINE_MS), fetchImpl: d.fetchImpl }
        )
      })
    }
  }
}

// One line for the orchestrator's conversation when Linear cannot be read.
export function linearTrouble(error: unknown): string {
  if (error instanceof LinearKeyRejected) return t('orchestrator.linear.signedOut')
  if (error instanceof LinearUnavailable) return t('orchestrator.linear.offline')
  return t('orchestrator.linear.failed', { message: messageOf(error) })
}
