import { z } from 'zod'
import type { LinearClient } from './api'
import { resolveOne } from './resolve'

const PAGE_SIZE = 50
const WORKFLOW_TYPES = [
  'triage',
  'backlog',
  'unstarted',
  'started',
  'completed',
  'canceled',
  'duplicate'
]
const pageInfo = z.object({ hasNextPage: z.boolean() })
const reply = z.object({
  team: z.object({
    id: z.string(),
    key: z.string(),
    name: z.string(),
    states: z.object({
      nodes: z.array(z.object({ name: z.string(), type: z.string(), position: z.number() })),
      pageInfo
    }),
    members: z.object({
      nodes: z.array(z.object({ name: z.string(), displayName: z.string(), email: z.string() })),
      pageInfo
    })
  }),
  labels: z.object({
    nodes: z.array(
      z.object({
        name: z.string(),
        isGroup: z.boolean(),
        parent: z.object({ name: z.string() }).nullable()
      })
    ),
    pageInfo
  })
})

export async function readTeam(client: LinearClient, input: { team: string }): Promise<unknown> {
  const id = await resolveOne(client, 'team', input.team)
  const { team, labels } = await client(
    `query Team($id: String!, $labels: IssueLabelFilter!) {
      team(id: $id) {
        id key name
        states(first: ${PAGE_SIZE}, includeArchived: false) {
          nodes { name type position }
          pageInfo { hasNextPage }
        }
        members(first: ${PAGE_SIZE}, includeArchived: false, filter: { active: { eq: true } }) {
          nodes { name displayName email }
          pageInfo { hasNextPage }
        }
      }
      labels: issueLabels(first: ${PAGE_SIZE}, includeArchived: false, filter: $labels) {
        nodes { name isGroup parent { name } }
        pageInfo { hasNextPage }
      }
    }`,
    { id, labels: { or: [{ team: { id: { eq: id } } }, { team: { null: true } }] } },
    reply
  )
  const typeOrder = (type: string): number => {
    const index = WORKFLOW_TYPES.indexOf(type)
    return index < 0 ? WORKFLOW_TYPES.length : index
  }
  return {
    id: team.id,
    key: team.key,
    name: team.name,
    statuses: team.states.nodes
      .sort((a, b) => typeOrder(a.type) - typeOrder(b.type) || a.position - b.position)
      .map(({ name, type }) => ({ name, type })),
    statusesMore: team.states.pageInfo.hasNextPage,
    labels: labels.nodes.map(({ name, isGroup, parent }) => ({
      name,
      isGroup,
      group: parent?.name ?? null
    })),
    labelsMore: labels.pageInfo.hasNextPage,
    members: team.members.nodes,
    membersMore: team.members.pageInfo.hasNextPage
  }
}
