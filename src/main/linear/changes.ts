import { z } from 'zod'
import { tEnglish } from '../../renderer/src/strings/t'
import { LINEAR_UUID } from '../../shared/linear'
import { type LinearClient, LinearUnavailable, LinearWriteUnknown } from './api'
import { issueRef } from './issues'
import { NAME_MAX, keywordOf, resolveOne, resolveOneAssignee } from './resolve'
import { attachFiles } from './upload'

export const TITLE_MAX = 255
export const TEXT_MAX = 65_000
export const LABELS_MAX = 20
export const LINK_MAX = 2048
export const FILES_MAX = 5

const PRIORITIES = ['none', 'urgent', 'high', 'medium', 'low'] as const
export type Priority = (typeof PRIORITIES)[number]

const name = z.string().min(1).max(NAME_MAX)
const labels = z.array(name).max(LABELS_MAX)
const title = z.string().min(1).max(TITLE_MAX)
const text = z.string().max(TEXT_MAX)
const issue = z.string()

export const createShape = {
  team: name,
  title,
  description: text.optional(),
  status: name.optional(),
  priority: z.enum(PRIORITIES).optional(),
  assignee: name.optional(),
  labels: labels.optional(),
  parent: issue.optional(),
  project: name.optional()
}

export const updateShape = {
  issue,
  title: title.optional(),
  description: text.optional(),
  status: name.optional(),
  priority: z.enum(PRIORITIES).optional(),
  assignee: name.optional(),
  addLabels: labels.optional(),
  removeLabels: labels.optional(),
  parent: issue.optional(),
  project: name.optional()
}

export const commentShape = {
  issue,
  body: text.min(1),
  replyTo: z.string().regex(LINEAR_UUID).optional(),
  files: z.array(z.string().min(1)).max(FILES_MAX).optional()
}

export const deleteCommentShape = { id: z.string().regex(LINEAR_UUID) }
export const editCommentShape = { ...deleteCommentShape, body: text.min(1) }

export const relateShape = {
  issue,
  type: z.enum(['blocks', 'blocked_by', 'related', 'duplicate_of']),
  other: issue
}

const RELATIONS: Record<z.output<typeof relateShape.type>, 'blocks' | 'related' | 'duplicate'> = {
  blocks: 'blocks',
  blocked_by: 'blocks',
  related: 'related',
  duplicate_of: 'duplicate'
}

export const attachShape = { issue, url: z.string(), title: title.optional() }

type Input<Shape extends z.ZodRawShape> = z.output<z.ZodObject<Shape>>

const priorityValue = (priority?: Priority): number | undefined =>
  priority === undefined ? undefined : PRIORITIES.indexOf(priority)

const isNone = (value: string): boolean => keywordOf(value) === 'none'

const ifGiven = async <T, R>(
  value: T | undefined,
  run: (value: T) => Promise<R> | R
): Promise<R | undefined> => (value === undefined ? undefined : run(value))

async function issueOf(client: LinearClient, ref: string): Promise<{ id: string; teamId: string }> {
  const { issue } = await client(
    `query IssueOf($id: String!) { issue(id: $id) { id team { id } } }`,
    { id: ref },
    z.object({ issue: z.object({ id: z.string(), team: z.object({ id: z.string() }) }) })
  )
  return { id: issue.id, teamId: issue.team.id }
}

async function mutate<T>(
  client: LinearClient,
  query: string,
  variables: Record<string, unknown>,
  schema: z.ZodType<T>
): Promise<T> {
  try {
    return await client(query, variables, schema)
  } catch (error) {
    throw error instanceof LinearUnavailable ? new LinearWriteUnknown() : error
  }
}

const made = z.object({ id: z.string(), url: z.string() })
const madeIssue = z.object({ identifier: z.string(), url: z.string() })

export async function createIssue(
  client: LinearClient,
  i: Input<typeof createShape>
): Promise<{ id: string; url: string }> {
  const parent = i.parent === undefined ? undefined : issueRef(i.parent)
  const team = resolveOne(client, 'team', i.team)
  // A wrong team also hides its statuses and labels, so its error is the one reported.
  const others = Promise.all([
    ifGiven(i.status, (status) => resolveOne(client, 'status', status, i.team)),
    ifGiven(i.labels, (names) =>
      Promise.all(names.map((label) => resolveOne(client, 'label', label, i.team)))
    ),
    ifGiven(i.assignee, (assignee) => resolveOneAssignee(client, assignee)),
    ifGiven(i.project, (project) => resolveOne(client, 'project', project)),
    ifGiven(parent, async (ref) => (await issueOf(client, ref)).id)
  ]).catch(async (error: unknown) => {
    await team
    throw error
  })
  const [teamId, [stateId, labelIds, assigneeId, projectId, parentId]] = await Promise.all([
    team,
    others
  ])
  const { issueCreate } = await mutate(
    client,
    `mutation CreateIssue($input: IssueCreateInput!) {
      issueCreate(input: $input) { issue { identifier url } }
    }`,
    {
      input: {
        teamId,
        title: i.title,
        description: i.description,
        stateId,
        priority: priorityValue(i.priority),
        assigneeId,
        labelIds,
        parentId,
        projectId
      }
    },
    z.object({ issueCreate: z.object({ issue: madeIssue }) })
  )
  return { id: issueCreate.issue.identifier, url: issueCreate.issue.url }
}

export async function updateIssue(
  client: LinearClient,
  i: Input<typeof updateShape>
): Promise<{ id: string; url: string; status: string }> {
  const { issue, addLabels, removeLabels, ...fields } = i
  const labelsGiven = Boolean(addLabels?.length || removeLabels?.length)
  const ref = issueRef(issue)
  const parent = i.parent === undefined || isNone(i.parent) ? i.parent : issueRef(i.parent)
  if (Object.values(fields).every((value) => value === undefined) && !labelsGiven)
    throw new Error(tEnglish('linear.tools.nothingToChange'))
  if ((addLabels?.length ?? 0) + (removeLabels?.length ?? 0) > LABELS_MAX)
    throw new Error(tEnglish('linear.tools.tooManyLabels', { max: LABELS_MAX }))
  const needsTeam = i.status !== undefined || labelsGiven
  const target = needsTeam ? await issueOf(client, ref) : { id: ref, teamId: undefined }
  const labelIds = async (names?: string[]): Promise<string[] | undefined> =>
    names?.length
      ? Promise.all(names.map((label) => resolveOne(client, 'label', label, target.teamId)))
      : undefined
  const [stateId, assigneeId, addedLabelIds, removedLabelIds, projectId, parentId] =
    await Promise.all([
      ifGiven(i.status, (status) => resolveOne(client, 'status', status, target.teamId)),
      ifGiven(i.assignee, (assignee) => resolveOneAssignee(client, assignee)),
      labelIds(addLabels),
      labelIds(removeLabels),
      ifGiven(i.project, (project) =>
        isNone(project) ? null : resolveOne(client, 'project', project)
      ),
      ifGiven(parent, async (other) => (isNone(other) ? null : (await issueOf(client, other)).id))
    ])
  const { issueUpdate } = await mutate(
    client,
    `mutation UpdateIssue($id: String!, $input: IssueUpdateInput!) {
      issueUpdate(id: $id, input: $input) { issue { identifier url state { name } } }
    }`,
    {
      id: target.id,
      input: {
        title: i.title,
        description: i.description,
        stateId,
        priority: priorityValue(i.priority),
        assigneeId,
        addedLabelIds,
        removedLabelIds,
        parentId,
        projectId
      }
    },
    z.object({
      issueUpdate: z.object({ issue: madeIssue.extend({ state: z.object({ name: z.string() }) }) })
    })
  )
  const { identifier, url, state } = issueUpdate.issue
  return { id: identifier, url, status: state.name }
}

export async function addComment(
  client: LinearClient,
  i: Input<typeof commentShape>,
  o: { worktree: string; signal: AbortSignal; fetchImpl?: typeof fetch }
): Promise<{ id: string; url: string }> {
  const paths = i.files ?? []
  const issueId = issueRef(i.issue)
  const attached = paths.length ? await attachFiles(client, paths, o) : ''
  const { commentCreate } = await mutate(
    client,
    `mutation Comment($input: CommentCreateInput!) {
      commentCreate(input: $input) { comment { id url } }
    }`,
    {
      input: {
        issueId,
        body: attached ? `${i.body}\n\n${attached}` : i.body,
        parentId: i.replyTo
      }
    },
    z.object({ commentCreate: z.object({ comment: made }) })
  )
  return commentCreate.comment
}

async function requireOwnComment(client: LinearClient, id: string): Promise<void> {
  const { viewer, comment } = await client(
    `query CommentAuthor($id: String!) {
      viewer { id }
      comment(id: $id) { user { id } }
    }`,
    { id },
    z.object({
      viewer: z.object({ id: z.string().min(1) }),
      comment: z.object({ user: z.object({ id: z.string() }).nullable() }).nullable()
    })
  )
  if (comment?.user?.id !== viewer.id) throw new Error(tEnglish('linear.tools.notYourComment'))
}

export async function editComment(
  client: LinearClient,
  i: Input<typeof editCommentShape>
): Promise<{ id: string; url: string }> {
  await requireOwnComment(client, i.id)
  const { commentUpdate } = await mutate(
    client,
    `mutation EditComment($id: String!, $input: CommentUpdateInput!) {
      commentUpdate(id: $id, input: $input) { comment { id url } }
    }`,
    { id: i.id, input: { body: i.body } },
    z.object({ commentUpdate: z.object({ comment: made }) })
  )
  return commentUpdate.comment
}

export async function deleteComment(
  client: LinearClient,
  i: Input<typeof deleteCommentShape>
): Promise<{ success: true }> {
  await requireOwnComment(client, i.id)
  const { commentDelete } = await mutate(
    client,
    `mutation DeleteComment($id: String!) {
      commentDelete(id: $id) { success }
    }`,
    { id: i.id },
    z.object({ commentDelete: z.object({ success: z.literal(true) }) })
  )
  return commentDelete
}

export async function relateIssues(
  client: LinearClient,
  i: Input<typeof relateShape>
): Promise<{ id: string; url: string }> {
  const issueId = issueRef(i.issue)
  const otherId = issueRef(i.other)
  if (issueId === otherId) throw new Error(tEnglish('linear.tools.sameIssue'))
  const swapped = i.type === 'blocked_by'
  const { issueRelationCreate } = await mutate(
    client,
    `mutation Relate($input: IssueRelationCreateInput!) {
      issueRelationCreate(input: $input) {
        issueRelation { id issue { url } relatedIssue { url } }
      }
    }`,
    {
      input: {
        issueId: swapped ? otherId : issueId,
        relatedIssueId: swapped ? issueId : otherId,
        type: RELATIONS[i.type]
      }
    },
    z.object({
      issueRelationCreate: z.object({
        issueRelation: z.object({
          id: z.string(),
          issue: z.object({ url: z.string() }),
          relatedIssue: z.object({ url: z.string() })
        })
      })
    })
  )
  const relation = issueRelationCreate.issueRelation
  return { id: relation.id, url: swapped ? relation.relatedIssue.url : relation.issue.url }
}

export async function unrelateIssues(
  client: LinearClient,
  i: Input<typeof relateShape>
): Promise<{ success: true }> {
  const issueId = issueRef(i.issue)
  const otherId = issueRef(i.other)
  if (issueId.toLowerCase() === otherId.toLowerCase())
    throw new Error(tEnglish('linear.tools.sameIssue'))
  const connection = z.object({
    nodes: z.array(
      z.object({ id: z.string(), type: z.string(), target: z.object({ id: z.string() }) })
    ),
    pageInfo: z.object({ hasNextPage: z.boolean() })
  })
  const { issue, other } = await client(
    `query Relations($id: String!, $other: String!) {
      issue(id: $id) {
        id
        relations(first: 50) {
          nodes { id type target: relatedIssue { id } }
          pageInfo { hasNextPage }
        }
        inverseRelations(first: 50) {
          nodes { id type target: issue { id } }
          pageInfo { hasNextPage }
        }
      }
      other: issue(id: $other) { id }
    }`,
    { id: issueId, other: otherId },
    z.object({
      issue: z.object({ id: z.string(), relations: connection, inverseRelations: connection }),
      other: z.object({ id: z.string() })
    })
  )
  if (issue.id.toLowerCase() === other.id.toLowerCase())
    throw new Error(tEnglish('linear.tools.sameIssue'))
  const connections =
    i.type === 'related'
      ? [issue.relations, issue.inverseRelations]
      : [i.type === 'blocked_by' ? issue.inverseRelations : issue.relations]
  const relation = connections
    .flatMap(({ nodes }) => nodes)
    .find(({ type, target }) => type === RELATIONS[i.type] && target.id === other.id)
  if (!relation)
    throw new Error(
      tEnglish(
        connections.some(({ pageInfo }) => pageInfo.hasNextPage)
          ? 'linear.tools.relationsIncomplete'
          : 'linear.tools.noRelation'
      )
    )
  const { issueRelationDelete } = await mutate(
    client,
    `mutation Unrelate($id: String!) {
      issueRelationDelete(id: $id) { success }
    }`,
    { id: relation.id },
    z.object({ issueRelationDelete: z.object({ success: z.literal(true) }) })
  )
  return issueRelationDelete
}

export async function attachLink(
  client: LinearClient,
  i: Input<typeof attachShape>
): Promise<{ id: string; url: string }> {
  const issueId = issueRef(i.issue)
  if (i.url.length > LINK_MAX || URL.parse(i.url)?.protocol !== 'https:')
    throw new Error(tEnglish('linear.tools.linkInvalid', { max: LINK_MAX }))
  const { attachmentLinkURL } = await mutate(
    client,
    `mutation Attach($issueId: String!, $url: String!, $title: String) {
      attachmentLinkURL(issueId: $issueId, url: $url, title: $title) { attachment { id url } }
    }`,
    { issueId, url: i.url, title: i.title },
    z.object({ attachmentLinkURL: z.object({ attachment: made }) })
  )
  return attachmentLinkURL.attachment
}
