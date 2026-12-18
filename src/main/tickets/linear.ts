import type { LinearCredential } from '../linear/credentials'
import { z } from 'zod'
import type { Ticket } from '../../shared/types'
import { t } from '../../renderer/src/strings/t'
import { LinearForbidden, LinearKeyRejected, linearClient } from '../linear/api'

export const LINEAR_LISTED = 50

const viewerTickets = z.object({
  viewer: z.object({
    assignedIssues: z.object({
      nodes: z.array(
        z.object({
          identifier: z.string(),
          title: z.string(),
          description: z.string().nullable(),
          url: z.string(),
          state: z.object({ name: z.string() })
        })
      )
    })
  })
})

export async function listLinearTickets(
  key: LinearCredential,
  o: { endpoint?: string; fetchImpl?: typeof fetch } = {}
): Promise<Ticket[]> {
  const client = linearClient(key, { ...o, signal: AbortSignal.timeout(10_000) })
  try {
    const data = await client(
      `{ viewer { assignedIssues(first: ${LINEAR_LISTED}, orderBy: updatedAt, filter: { state: { type: { nin: ["completed", "canceled"] } } }) { nodes { identifier title description url state { name } } } } }`,
      {},
      viewerTickets
    )
    return data.viewer.assignedIssues.nodes.map((issue) => ({
      provider: 'linear',
      id: issue.identifier,
      title: issue.title,
      body: issue.description ?? '',
      url: issue.url,
      state: issue.state.name
    }))
  } catch (error) {
    if (error instanceof LinearKeyRejected || error instanceof LinearForbidden)
      throw new LinearKeyRejected()
    throw new Error(t('tickets.linearFailed'), { cause: error })
  }
}
