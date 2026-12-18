import { z } from 'zod'
import { tEnglish } from '../../renderer/src/strings/t'
import { type JiraClient, JiraUnavailable, JiraWriteUnknown } from './api'
import { jiraBrowseUrl, jiraIssueKey } from './issues'
import {
  NAME_MAX,
  resolveAssignee,
  resolveLinkType,
  resolvePriority,
  resolveTransition
} from './resolve'

const TITLE_MAX = 255
const TEXT_MAX = 32_000
const LABELS_MAX = 20

const name = z.string().trim().min(1).max(NAME_MAX)
const labels = z.array(name).max(LABELS_MAX)
const issue = z.string().min(1).max(500)
const title = z.string().trim().min(1).max(TITLE_MAX)
const text = z.string().max(TEXT_MAX)

export const createShape = {
  project: z.string().regex(/^[A-Za-z][A-Za-z0-9_]{0,99}$/),
  type: name.default('Task'),
  title,
  description: text.optional(),
  labels: labels.optional(),
  priority: name.optional(),
  assignee: name.optional()
}

export const updateShape = {
  issue,
  title: title.optional(),
  description: text.optional(),
  status: name.optional(),
  assignee: name.optional(),
  priority: name.optional(),
  labels: labels.optional(),
  addLabels: labels.optional(),
  removeLabels: labels.optional()
}

export const commentShape = { issue, body: text.min(1) }

export const linkShape = { issue, type: name, other: issue }

type Input<Shape extends z.ZodRawShape> = z.output<z.ZodObject<Shape>>

// The edit was saved and only the transition after it failed.
export class JiraStatusNotChanged extends Error {
  constructor(readonly reason: unknown) {
    super()
  }
}

// A write whose reply never arrived may still have been applied.
async function write<T>(
  client: JiraClient,
  method: 'POST' | 'PUT',
  path: string,
  body: unknown,
  schema: z.ZodType<T>
): Promise<T> {
  try {
    return await client(method, path, body, schema)
  } catch (error) {
    throw error instanceof JiraUnavailable ? new JiraWriteUnknown() : error
  }
}

// Fields create and update both set; a null assignee clears it.
const sharedFields = (
  i: { description?: string; labels?: string[] },
  priorityId: string | undefined,
  assigneeId: string | null | undefined
): Record<string, unknown> => ({
  ...(i.description !== undefined && { description: i.description }),
  ...(i.labels !== undefined && { labels: i.labels }),
  ...(priorityId !== undefined && { priority: { id: priorityId } }),
  ...(assigneeId !== undefined && { assignee: assigneeId && { accountId: assigneeId } })
})

export async function createJiraIssue(
  client: JiraClient,
  site: string,
  i: Input<typeof createShape>
): Promise<{ id: string; url: string }> {
  const project = i.project.toUpperCase()
  const [priorityId, assigneeId] = await Promise.all([
    i.priority && resolvePriority(client, i.priority),
    i.assignee && resolveAssignee(client, i.assignee, { project })
  ])
  const made = await write(
    client,
    'POST',
    '/issue',
    {
      fields: {
        project: { key: project },
        issuetype: { name: i.type },
        summary: i.title,
        ...sharedFields(i, priorityId, assigneeId)
      }
    },
    z.object({ key: z.string() })
  )
  return { id: made.key, url: jiraBrowseUrl(site, made.key) }
}

export async function updateJiraIssue(
  client: JiraClient,
  site: string,
  i: Input<typeof updateShape>
): Promise<{ id: string; url: string }> {
  const key = jiraIssueKey(i.issue, site)
  const labelChanges = [
    ...(i.addLabels ?? []).map((label) => ({ add: label })),
    ...(i.removeLabels ?? []).map((label) => ({ remove: label }))
  ]
  if (i.labels !== undefined && labelChanges.length)
    throw new Error(tEnglish('jira.tools.labelsSetOrChange'))
  if (labelChanges.length > LABELS_MAX)
    throw new Error(tEnglish('jira.tools.tooManyLabels', { max: LABELS_MAX }))
  const given = [i.title, i.description, i.status, i.assignee, i.priority, i.labels]
  if (!labelChanges.length && given.every((value) => value === undefined))
    throw new Error(tEnglish('jira.tools.nothingToChange'))
  const [transitionId, priorityId, assigneeId] = await Promise.all([
    i.status && resolveTransition(client, key, i.status),
    i.priority && resolvePriority(client, i.priority),
    i.assignee && resolveAssignee(client, i.assignee, { issue: key })
  ])
  const fields = {
    ...(i.title !== undefined && { summary: i.title }),
    ...sharedFields(i, priorityId, assigneeId)
  }
  const hasFields = Object.keys(fields).length > 0
  const edits = hasFields || labelChanges.length > 0
  if (edits)
    await write(
      client,
      'PUT',
      `/issue/${key}`,
      {
        ...(hasFields && { fields }),
        ...(labelChanges.length > 0 && { update: { labels: labelChanges } })
      },
      z.undefined()
    )
  if (transitionId !== undefined)
    try {
      await write(
        client,
        'POST',
        `/issue/${key}/transitions`,
        { transition: { id: transitionId } },
        z.undefined()
      )
    } catch (error) {
      throw edits && !(error instanceof JiraWriteUnknown) ? new JiraStatusNotChanged(error) : error
    }
  return { id: key, url: jiraBrowseUrl(site, key) }
}

export async function commentJiraIssue(
  client: JiraClient,
  site: string,
  i: Input<typeof commentShape>
): Promise<{ id: string; url: string }> {
  const key = jiraIssueKey(i.issue, site)
  const made = await write(
    client,
    'POST',
    `/issue/${key}/comment`,
    { body: i.body },
    z.object({ id: z.string() })
  )
  return {
    id: made.id,
    url: `${jiraBrowseUrl(site, key)}?focusedCommentId=${encodeURIComponent(made.id)}`
  }
}

export async function linkJiraIssues(
  client: JiraClient,
  site: string,
  i: Input<typeof linkShape>
): Promise<{ link: string }> {
  const from = jiraIssueKey(i.issue, site)
  const to = jiraIssueKey(i.other, site)
  if (from === to) throw new Error(tEnglish('jira.tools.sameIssue'))
  const type = await resolveLinkType(client, i.type)
  // Jira shows the outward phrase on inwardIssue: this reads "from <outward> to".
  await write(
    client,
    'POST',
    '/issueLink',
    { type: { id: type.id }, inwardIssue: { key: from }, outwardIssue: { key: to } },
    z.unknown()
  )
  return { link: `${from} ${type.outward} ${to}` }
}
