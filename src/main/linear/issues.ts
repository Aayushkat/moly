import { z } from 'zod'
import { tEnglish } from '../../renderer/src/strings/t'
import { LINEAR_ID, LINEAR_UUID, linearIssueUrlId } from '../../shared/linear'
import { MAX_TICKET_BODY } from '../tickets/tickets'
import type { LinearClient } from './api'
import { type MediaLink, issueMedia, throughLink } from './media'
import { type Resolved, resolveAssignee, resolveName } from './resolve'

export const COMMENT_BUDGET = 30_000
const CONNECTION_FIRST = 50

export function issueRef(input: string): string {
  if (LINEAR_ID.test(input)) return input.toUpperCase()
  if (LINEAR_UUID.test(input)) return input
  const fromUrl = linearIssueUrlId(input)
  if (fromUrl) return fromUrl.id.toUpperCase()
  throw new Error(tEnglish('linear.tools.badIssue'))
}

const named = z.object({ name: z.string() }).nullable()
const pageInfo = z.object({ hasNextPage: z.boolean() })
const connection = <T extends z.ZodType>(
  node: T
): z.ZodObject<{ nodes: z.ZodArray<T>; pageInfo: typeof pageInfo }> =>
  z.object({ nodes: z.array(node), pageInfo })
const linkedIssue = z.object({ identifier: z.string(), title: z.string() })

const commentsSchema = z.object({
  edges: z.array(
    z.object({
      cursor: z.string(),
      node: z.object({
        id: z.string(),
        body: z.string(),
        createdAt: z.string(),
        user: named,
        parent: z.object({ id: z.string() }).nullable()
      })
    })
  ),
  pageInfo
})

const issueFields = z.object({
  url: z.string(),
  title: z.string(),
  branchName: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
  priorityLabel: z.string(),
  state: z.object({ name: z.string(), type: z.string() }),
  team: z.object({ key: z.string(), name: z.string() }),
  assignee: named,
  creator: named,
  project: named,
  parent: linkedIssue.nullable(),
  labels: connection(z.object({ name: z.string() })),
  children: connection(linkedIssue.extend({ state: z.object({ name: z.string() }) })),
  relations: connection(z.object({ type: z.string(), relatedIssue: linkedIssue })),
  inverseRelations: connection(z.object({ type: z.string(), issue: linkedIssue })),
  attachments: connection(z.object({ title: z.string(), url: z.string() }))
})

const FIELDS = `
  url title branchName createdAt updatedAt priorityLabel
  state { name type }
  team { key name }
  assignee { name }
  creator { name }
  project { name }
  parent { identifier title }
  labels(first: ${CONNECTION_FIRST}) { nodes { name } pageInfo { hasNextPage } }
  children(first: ${CONNECTION_FIRST}) { nodes { identifier title state { name } } pageInfo { hasNextPage } }
  relations(first: ${CONNECTION_FIRST}) { nodes { type relatedIssue { identifier title } } pageInfo { hasNextPage } }
  inverseRelations(first: ${CONNECTION_FIRST}) { nodes { type issue { identifier title } } pageInfo { hasNextPage } }
  attachments(first: ${CONNECTION_FIRST}) { nodes { title url } pageInfo { hasNextPage } }`

const COMMENTS = `
  comments(first: ${CONNECTION_FIRST}, orderBy: createdAt, after: $commentsBefore) {
    edges { cursor node { id body createdAt user { name } parent { id } } }
    pageInfo { hasNextPage }
  }`

const RELATION_TYPES: Record<string, string> = { duplicate: 'duplicate_of' }
const INVERSE_RELATION_TYPES: Record<string, string> = {
  blocks: 'blocked_by',
  duplicate: 'duplicated_by'
}

export interface IssueComment {
  id: string
  author: string | null
  createdAt: string
  replyTo: string | null
  body: string
  cut?: true
}

export interface IssueFields {
  url: string
  title: string
  status: { name: string; type: string }
  team: { key: string; name: string }
  priority: string
  assignee: string | null
  creator: string | null
  labels: string[]
  labelsMore: boolean
  project: string | null
  parent: { id: string; title: string } | null
  subIssues: { id: string; title: string; status: string }[]
  subIssuesMore: boolean
  relations: { type: string; id: string; title: string }[]
  relationsMore: boolean
  attachments: { title: string; url: string }[]
  attachmentsMore: boolean
  branchName: string
  createdAt: string
  updatedAt: string
}

interface DescriptionPage {
  description: string
  descriptionNext: number | null
}

interface CommentPage {
  comments: IssueComment[]
  moreComments: string | null
}

interface IssueMedia {
  images: MediaLink[]
  files: MediaLink[]
}

export type FullIssue = { id: string } & IssueFields & DescriptionPage & CommentPage & IssueMedia
export type IssuePart = { id: string } & Partial<DescriptionPage> &
  Partial<CommentPage> &
  IssueMedia
export type IssueView = FullIssue | IssuePart

function descriptionPage(
  description: string,
  from: number
): { page: DescriptionPage; mediaText: string } {
  const points = [...description]
  const end = from + MAX_TICKET_BODY
  const text = points.slice(from, end).join('')
  return {
    page: { description: text, descriptionNext: end < points.length ? end : null },
    mediaText: throughLink(points.slice(from).join(''), text.length)
  }
}

function commentPage(page: z.output<typeof commentsSchema>): CommentPage {
  const kept: IssueComment[] = []
  let used = 0
  let cursor: string | null = null
  for (const { cursor: at, node } of page.edges) {
    const points = [...node.body]
    const fits = used + points.length <= COMMENT_BUDGET
    if (!fits && kept.length > 0) break
    used += points.length
    cursor = at
    kept.push({
      id: node.id,
      author: node.user?.name ?? null,
      createdAt: node.createdAt,
      replyTo: node.parent?.id ?? null,
      body: fits ? node.body : points.slice(0, COMMENT_BUDGET).join(''),
      ...(!fits && { cut: true as const })
    })
    if (!fits) break
  }
  const older = kept.length < page.edges.length || page.pageInfo.hasNextPage
  return { comments: kept.reverse(), moreComments: older ? cursor : null }
}

function mediaOf(
  description: string,
  comments: IssueComment[] = [],
  attachments: IssueFields['attachments'] = []
): IssueMedia {
  return issueMedia([description, ...comments.map(({ body }) => body)].join('\n'), attachments)
}

function issueFieldsView(issue: z.output<typeof issueFields>): IssueFields {
  return {
    url: issue.url,
    title: issue.title,
    status: issue.state,
    team: issue.team,
    priority: issue.priorityLabel,
    assignee: issue.assignee?.name ?? null,
    creator: issue.creator?.name ?? null,
    labels: issue.labels.nodes.map(({ name }) => name),
    labelsMore: issue.labels.pageInfo.hasNextPage,
    project: issue.project?.name ?? null,
    parent: issue.parent && { id: issue.parent.identifier, title: issue.parent.title },
    subIssues: issue.children.nodes.map((child) => ({
      id: child.identifier,
      title: child.title,
      status: child.state.name
    })),
    subIssuesMore: issue.children.pageInfo.hasNextPage,
    relations: [
      ...issue.relations.nodes.map(({ type, relatedIssue }) => ({
        type: RELATION_TYPES[type] ?? type,
        id: relatedIssue.identifier,
        title: relatedIssue.title
      })),
      ...issue.inverseRelations.nodes.map(({ type, issue: other }) => ({
        type: INVERSE_RELATION_TYPES[type] ?? type,
        id: other.identifier,
        title: other.title
      }))
    ],
    relationsMore:
      issue.relations.pageInfo.hasNextPage || issue.inverseRelations.pageInfo.hasNextPage,
    attachments: issue.attachments.nodes,
    attachmentsMore: issue.attachments.pageInfo.hasNextPage,
    branchName: issue.branchName,
    createdAt: issue.createdAt,
    updatedAt: issue.updatedAt
  }
}

const issuePart = z.object({
  identifier: z.string(),
  description: z.string().nullable().optional(),
  comments: commentsSchema.optional()
})

const readQuery = (selection: string, withComments: boolean): string =>
  `query ReadIssue($id: String!${withComments ? ', $commentsBefore: String' : ''}) {
    issue(id: $id) {
      identifier
      ${selection}
      ${withComments ? COMMENTS : ''}
    }
  }`

export async function readFullIssue(client: LinearClient, ref: string): Promise<FullIssue> {
  const { issue } = await client(
    readQuery(`${FIELDS} description`, true),
    { id: ref, commentsBefore: null },
    z.object({ issue: issueFields.extend({ ...issuePart.shape, comments: commentsSchema }) })
  )
  const description = descriptionPage(issue.description ?? '', 0)
  const comments = commentPage(issue.comments)
  return {
    id: issue.identifier,
    ...issueFieldsView(issue),
    ...description.page,
    ...comments,
    ...mediaOf(description.mediaText, comments.comments, issue.attachments.nodes)
  }
}

export async function readIssue(
  client: LinearClient,
  ref: string,
  part: { descriptionFrom?: number; commentsBefore?: string } = {}
): Promise<IssueView> {
  if (part.descriptionFrom === undefined && part.commentsBefore === undefined)
    return readFullIssue(client, ref)
  const withComments = part.commentsBefore !== undefined
  const { issue } = await client(
    readQuery(part.descriptionFrom === undefined ? '' : 'description', withComments),
    withComments ? { id: ref, commentsBefore: part.commentsBefore } : { id: ref },
    z.object({ issue: issuePart })
  )
  const description =
    part.descriptionFrom === undefined
      ? null
      : descriptionPage(issue.description ?? '', part.descriptionFrom)
  const comments = issue.comments && commentPage(issue.comments)
  return {
    id: issue.identifier,
    ...description?.page,
    ...comments,
    ...mediaOf(description?.mediaText ?? '', comments?.comments)
  }
}

export interface FindInput {
  query?: string
  team?: string
  assignee?: string
  status?: string
  label?: string
  project?: string
  includeDone?: boolean
  count: number
  cursor?: string
}

export interface IssueSummary {
  id: string
  title: string
  status: string
  team: string
  assignee: string | null
  priority: string
  url: string
  updatedAt: string
}

interface ResolvedFilters {
  team?: Resolved
  assignee?: Resolved | 'none'
}

const byIds = (resolved: Resolved): { id: { in: string[] } } => ({
  id: { in: 'ids' in resolved ? resolved.ids : [resolved.id] }
})

const nameOrId = (text: string): Record<string, unknown> =>
  LINEAR_UUID.test(text) ? { id: { eq: text } } : { name: { eqIgnoreCase: text } }

function assigneeFilter(
  i: FindInput,
  resolved: ResolvedFilters['assignee']
): Record<string, unknown> | undefined {
  if (resolved === 'none') return { null: true }
  if (resolved) return byIds(resolved)
  const keyword = (
    i.assignee ?? (i.query === undefined && i.team === undefined ? 'me' : 'anyone')
  ).toLowerCase()
  return keyword === 'me' ? { isMe: { eq: true } } : undefined
}

function issueFilter(i: FindInput, resolved: ResolvedFilters): Record<string, unknown> {
  const assignee = assigneeFilter(i, resolved.assignee)
  return {
    ...(resolved.team && { team: byIds(resolved.team) }),
    ...(i.status
      ? { state: nameOrId(i.status) }
      : !i.includeDone && { state: { type: { nin: ['completed', 'canceled'] } } }),
    ...(assignee && { assignee }),
    ...(i.label && { labels: { some: nameOrId(i.label) } }),
    ...(i.project && { project: nameOrId(i.project) })
  }
}

const summaryFields = `identifier title url priorityLabel updatedAt state { name } team { key } assignee { name }`

const pageFields = `nodes { ${summaryFields} } pageInfo { hasNextPage endCursor }`

const foundPage = z.object({
  result: z.object({
    nodes: z.array(
      z.object({
        identifier: z.string(),
        title: z.string(),
        url: z.string(),
        priorityLabel: z.string(),
        updatedAt: z.string(),
        state: z.object({ name: z.string() }),
        team: z.object({ key: z.string() }),
        assignee: named
      })
    ),
    pageInfo: z.object({ hasNextPage: z.boolean(), endCursor: z.string().nullable() })
  })
})

const FIND_QUERY = `query FindIssues($filter: IssueFilter, $first: Int!, $after: String) {
  result: issues(filter: $filter, first: $first, after: $after, orderBy: updatedAt) {
    ${pageFields}
  }
}`

const SEARCH_QUERY = `query SearchIssues($term: String!, $filter: IssueFilter, $first: Int!, $after: String) {
  result: searchIssues(term: $term, filter: $filter, first: $first, after: $after) {
    ${pageFields}
  }
}`

export async function findIssues(
  client: LinearClient,
  i: FindInput
): Promise<{ issues: IssueSummary[]; nextCursor: string | null }> {
  const assignee = i.assignee?.toLowerCase()
  const [team, person] = await Promise.all([
    i.team ? resolveName(client, 'team', i.team) : undefined,
    i.assignee && assignee !== 'me' && assignee !== 'anyone'
      ? resolveAssignee(client, i.assignee)
      : undefined,
    i.status && resolveName(client, 'status', i.status),
    i.label && resolveName(client, 'label', i.label),
    i.project && resolveName(client, 'project', i.project)
  ])
  const variables = {
    filter: issueFilter(i, { team, assignee: person }),
    first: i.count,
    after: i.cursor ?? null
  }
  const { result } =
    i.query === undefined
      ? await client(FIND_QUERY, variables, foundPage)
      : await client(SEARCH_QUERY, { ...variables, term: i.query }, foundPage)
  return {
    issues: result.nodes.map((issue) => ({
      id: issue.identifier,
      title: issue.title,
      status: issue.state.name,
      team: issue.team.key,
      assignee: issue.assignee?.name ?? null,
      priority: issue.priorityLabel,
      url: issue.url,
      updatedAt: issue.updatedAt
    })),
    nextCursor: result.pageInfo.hasNextPage ? result.pageInfo.endCursor : null
  }
}
