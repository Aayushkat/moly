import { z } from 'zod'
import { tEnglish } from '../../renderer/src/strings/t'
import { commentsWithinBudget, textPage } from '../tickets/read-budget'
import type { JiraClient } from './api'

const ISSUE_KEY = /^[A-Z][A-Z0-9_]*-[1-9]\d{0,9}$/
const COMMENTS_PAGE = 50
const LIST_MAX = 50

export const jiraBrowseUrl = (site: string, key: string): string => `${site}/browse/${key}`

// The key is checked here because it goes into a URL path.
export function jiraIssueKey(input: string, site: string): string {
  const text = input.trim()
  if (ISSUE_KEY.test(text.toUpperCase())) return text.toUpperCase()
  let url: URL
  try {
    url = new URL(text)
  } catch {
    throw new Error(tEnglish('jira.tools.badIssue', { site }))
  }
  const key = /^\/browse\/([^/]+)\/?$/.exec(url.pathname)?.[1]?.toUpperCase()
  if (url.origin !== site || !key || !ISSUE_KEY.test(key))
    throw new Error(tEnglish('jira.tools.badIssue', { site }))
  return key
}

const person = z.object({ displayName: z.string() }).nullable().optional()
const named = z.object({ name: z.string() }).nullable().optional()
const linked = z.object({ key: z.string(), fields: z.object({ summary: z.string() }) })

const issueFields = z.object({
  summary: z.string(),
  issuetype: z.object({ name: z.string() }),
  status: z.object({ name: z.string(), statusCategory: z.object({ key: z.string() }) }),
  project: z.object({ key: z.string(), name: z.string() }),
  priority: named,
  assignee: person,
  reporter: person,
  labels: z.array(z.string()).default([]),
  parent: linked.optional(),
  subtasks: z
    .array(
      z.object({
        key: z.string(),
        fields: z.object({ summary: z.string(), status: z.object({ name: z.string() }) })
      })
    )
    .default([]),
  issuelinks: z
    .array(
      z.object({
        type: z.object({ inward: z.string(), outward: z.string() }),
        inwardIssue: linked.optional(),
        outwardIssue: linked.optional()
      })
    )
    .default([]),
  created: z.string(),
  updated: z.string(),
  description: z.string().nullable().optional()
})

const READ_FIELDS = Object.keys(issueFields.shape).join(',')

const commentsReply = z.object({
  startAt: z.number(),
  total: z.number(),
  comments: z.array(
    z.object({
      id: z.string(),
      author: person,
      created: z.string(),
      body: z.string()
    })
  )
})

interface JiraComment {
  id: string
  author: string | null
  createdAt: string
  body: string
  cut?: true
}

interface DescriptionPage {
  description: string
  descriptionNext: number | null
}

interface CommentPage {
  comments: JiraComment[]
  moreComments: number | null
}

interface JiraIssueFields {
  url: string
  title: string
  type: string
  status: { name: string; category: string }
  project: { key: string; name: string }
  priority: string | null
  assignee: string | null
  reporter: string | null
  labels: string[]
  parent: { id: string; title: string } | null
  subIssues: { id: string; title: string; status: string }[]
  subIssuesMore: boolean
  links: { type: string; id: string; title: string }[]
  linksMore: boolean
  createdAt: string
  updatedAt: string
}

export type JiraIssueView = { id: string } & (
  | (JiraIssueFields & DescriptionPage & CommentPage)
  | (Partial<DescriptionPage> & Partial<CommentPage>)
)

function descriptionPage(description: string, from: number): DescriptionPage {
  const { page, next } = textPage(description, from)
  return { description: page, descriptionNext: next }
}

// Newest first from Jira; each page is returned oldest first, older pages through moreComments.
function commentPage(page: z.output<typeof commentsReply>): CommentPage {
  const kept = commentsWithinBudget(
    page.comments.map((comment) => ({
      id: comment.id,
      author: comment.author?.displayName ?? null,
      createdAt: comment.created,
      body: comment.body
    }))
  )
  const next = page.startAt + kept.length
  return { comments: kept.reverse(), moreComments: next < page.total ? next : null }
}

const readComments = (client: JiraClient, key: string, from: number): Promise<CommentPage> =>
  client(
    'GET',
    `/issue/${key}/comment?startAt=${from}&maxResults=${COMMENTS_PAGE}&orderBy=-created`,
    undefined,
    commentsReply
  ).then(commentPage)

function fieldsView(
  site: string,
  key: string,
  fields: z.output<typeof issueFields>
): JiraIssueFields {
  return {
    url: jiraBrowseUrl(site, key),
    title: fields.summary,
    type: fields.issuetype.name,
    status: { name: fields.status.name, category: fields.status.statusCategory.key },
    project: fields.project,
    priority: fields.priority?.name ?? null,
    assignee: fields.assignee?.displayName ?? null,
    reporter: fields.reporter?.displayName ?? null,
    labels: fields.labels,
    parent: fields.parent ? { id: fields.parent.key, title: fields.parent.fields.summary } : null,
    subIssues: fields.subtasks.slice(0, LIST_MAX).map((sub) => ({
      id: sub.key,
      title: sub.fields.summary,
      status: sub.fields.status.name
    })),
    subIssuesMore: fields.subtasks.length > LIST_MAX,
    links: fields.issuelinks.slice(0, LIST_MAX).flatMap(({ type, inwardIssue, outwardIssue }) => {
      const other = outwardIssue ?? inwardIssue
      if (!other) return []
      return [
        {
          type: outwardIssue ? type.outward : type.inward,
          id: other.key,
          title: other.fields.summary
        }
      ]
    }),
    linksMore: fields.issuelinks.length > LIST_MAX,
    createdAt: fields.created,
    updatedAt: fields.updated
  }
}

export async function readJiraIssue(
  client: JiraClient,
  site: string,
  key: string,
  part: { descriptionFrom?: number; commentsFrom?: number } = {}
): Promise<JiraIssueView> {
  if (part.descriptionFrom === undefined && part.commentsFrom === undefined) {
    const [issue, comments] = await Promise.all([
      client(
        'GET',
        `/issue/${key}?fields=${READ_FIELDS}`,
        undefined,
        z.object({ key: z.string(), fields: issueFields })
      ),
      readComments(client, key, 0)
    ])
    return {
      id: issue.key,
      ...fieldsView(site, issue.key, issue.fields),
      ...descriptionPage(issue.fields.description ?? '', 0),
      ...comments
    }
  }
  const [description, comments] = await Promise.all([
    part.descriptionFrom === undefined
      ? undefined
      : client(
          'GET',
          `/issue/${key}?fields=description`,
          undefined,
          z.object({ fields: issueFields.pick({ description: true }) })
        ).then(({ fields }) =>
          descriptionPage(fields.description ?? '', part.descriptionFrom ?? 0)
        ),
    part.commentsFrom === undefined ? undefined : readComments(client, key, part.commentsFrom)
  ])
  return { id: key, ...description, ...comments }
}

// Characters Jira's text search treats as syntax, and the quote that would end the JQL string.
const TEXT_SYNTAX = /[+\-&|!(){}[\]^~*?\\:"/]/g
// Upper-case only, these are operators in a text search; lower-cased they are plain words.
const TEXT_OPERATORS = /\b(?:AND|OR|NOT)\b/g

export function textJql(text: string): string {
  const words = text
    .replace(TEXT_SYNTAX, ' ')
    .replace(TEXT_OPERATORS, (word) => word.toLowerCase())
    .replace(/\s+/g, ' ')
    .trim()
  if (!words) throw new Error(tEnglish('jira.tools.emptyText'))
  return `text ~ "${words}" ORDER BY updated DESC`
}

export const FIND_MAX = 50

export const findShape = {
  jql: z.string().min(1).max(2_000).optional(),
  text: z.string().min(1).max(200).optional(),
  count: z.number().int().min(1).max(FIND_MAX).default(20),
  cursor: z.string().min(1).max(2_000).optional()
}

const SUMMARY = {
  summary: true,
  issuetype: true,
  status: true,
  project: true,
  priority: true,
  assignee: true,
  updated: true
} as const

interface JiraIssueSummary {
  id: string
  title: string
  type: string
  status: string
  project: string
  priority: string | null
  assignee: string | null
  url: string
  updatedAt: string
}

const foundPage = z.object({
  issues: z.array(z.object({ key: z.string(), fields: issueFields.pick(SUMMARY) })),
  nextPageToken: z.string().nullable().optional()
})

export async function findJiraIssues(
  client: JiraClient,
  site: string,
  input: z.output<z.ZodObject<typeof findShape>>
): Promise<{ issues: JiraIssueSummary[]; nextCursor: string | null }> {
  if ((input.jql === undefined) === (input.text === undefined))
    throw new Error(tEnglish('jira.tools.jqlOrText'))
  const page = await client(
    'POST',
    '/search/jql',
    {
      jql: input.jql ?? textJql(input.text ?? ''),
      maxResults: input.count,
      fields: Object.keys(SUMMARY),
      ...(input.cursor !== undefined && { nextPageToken: input.cursor })
    },
    foundPage
  )
  return {
    issues: page.issues.map(({ key, fields }) => ({
      id: key,
      title: fields.summary,
      type: fields.issuetype.name,
      status: fields.status.name,
      project: fields.project.key,
      priority: fields.priority?.name ?? null,
      assignee: fields.assignee?.displayName ?? null,
      url: jiraBrowseUrl(site, key),
      updatedAt: fields.updated
    })),
    nextCursor: page.nextPageToken ?? null
  }
}
