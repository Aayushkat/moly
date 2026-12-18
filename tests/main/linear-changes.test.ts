import { expect, it } from 'vitest'
import { z } from 'zod'
import { type LinearClient, LinearUnavailable, LinearWriteUnknown } from '../../src/main/linear/api'
import {
  LABELS_MAX,
  LINK_MAX,
  TEXT_MAX,
  TITLE_MAX,
  addComment,
  attachLink,
  commentShape,
  createIssue,
  createShape,
  relateIssues,
  relateShape,
  updateIssue,
  updateShape
} from '../../src/main/linear/changes'
import { t } from '../../src/renderer/src/strings/t'

const noFiles = { worktree: '', signal: new AbortController().signal }

type Kind = 'Team' | 'WorkflowState' | 'IssueLabel' | 'Project' | 'User'
interface Node {
  id: string
  shown: string
  scope: unknown
}
type World = Record<Kind, Node[]>
interface Call {
  op: string
  query: string
  variables: Record<string, unknown>
}

const urlOf = (id: string): string => `https://linear.app/acme/issue/${id}`
const ISSUE_TEAM = '00000000-0000-4000-8000-0000000000e0'

const WORLD: World = {
  Team: [{ id: 'team-eng', shown: 'ENG', scope: 'Engineering' }],
  WorkflowState: [{ id: 'state-progress', shown: 'In Progress', scope: { key: 'ENG' } }],
  IssueLabel: [
    { id: 'label-bug', shown: 'Bug', scope: { key: 'ENG' } },
    { id: 'label-ui', shown: 'UI', scope: null }
  ],
  Project: [{ id: 'project-web', shown: 'Web', scope: { nodes: [{ key: 'ENG' }] } }],
  User: [{ id: 'user-ann', shown: 'Ann', scope: 'ann@acme.com' }]
}

function reply(call: Call, world: World): unknown {
  const input = call.variables.input as Record<string, string> | undefined
  switch (call.op) {
    case 'Resolve': {
      const kind = /\$filter: (\w+)Filter/.exec(call.query)?.[1] as Kind
      const filter = JSON.stringify(call.variables.filter)
      const part = /"containsIgnoreCase":"([^"]*)"/.exec(filter)
      const exact = /"eqIgnoreCase":"([^"]*)"/.exec(filter)
      const text = (part ?? exact)?.[1].toLowerCase() ?? ''
      const found = world[kind].filter(({ shown }) =>
        part ? shown.toLowerCase().includes(text) : shown.toLowerCase() === text
      )
      return { result: { nodes: found.slice(0, 10), pageInfo: { hasNextPage: found.length > 10 } } }
    }
    case 'Viewer':
      return { viewer: { id: 'user-me' } }
    case 'IssueOf':
      return { issue: { id: `id-${String(call.variables.id)}`, team: { id: ISSUE_TEAM } } }
    case 'CreateIssue':
      return { issueCreate: { issue: { identifier: 'ENG-9', url: urlOf('ENG-9') } } }
    case 'UpdateIssue':
      return {
        issueUpdate: {
          issue: { identifier: 'ENG-7', url: urlOf('ENG-7'), state: { name: 'In Progress' } }
        }
      }
    case 'Comment':
      return { commentCreate: { comment: { id: 'comment-1', url: `${urlOf('ENG-7')}#c1` } } }
    case 'Relate':
      return {
        issueRelationCreate: {
          issueRelation: {
            id: 'relation-1',
            issue: { url: urlOf(input?.issueId ?? '') },
            relatedIssue: { url: urlOf(input?.relatedIssueId ?? '') }
          }
        }
      }
    case 'Attach':
      return { attachmentLinkURL: { attachment: { id: 'attachment-1', url: call.variables.url } } }
    default:
      throw new Error(`unexpected ${call.op}`)
  }
}

function fakeLinear(
  world: World = WORLD,
  fail: (op: string) => Error | undefined = () => undefined
): { client: LinearClient; calls: Call[]; maxInFlight: () => number } {
  const calls: Call[] = []
  let inFlight = 0
  let most = 0
  const client: LinearClient = async (query, variables, schema) => {
    const call = { op: /(?:query|mutation) (\w+)/.exec(query)?.[1] ?? '', query, variables }
    calls.push(call)
    most = Math.max(most, ++inFlight)
    await Promise.resolve()
    await Promise.resolve()
    inFlight--
    const failure = fail(call.op)
    if (failure) throw failure
    return schema.parse(reply(call, world))
  }
  return { client, calls, maxInFlight: () => most }
}

const ops = (calls: Call[]): string[] => calls.map(({ op }) => op)
const lookupOf = (calls: Call[], kind: Kind): Call | undefined =>
  calls.find(({ op, query }) => op === 'Resolve' && query.includes(`$filter: ${kind}Filter`))
const sent = (call: Call | undefined): unknown => JSON.parse(JSON.stringify(call?.variables))

const MUTATIONS = ['CreateIssue', 'UpdateIssue', 'Comment', 'Relate', 'Attach']
const FULL_CREATE = {
  team: 'eng',
  title: 'Fix login',
  description: 'Steps',
  status: 'in progress',
  priority: 'high',
  assignee: 'ann',
  labels: ['bug', 'ui'],
  parent: 'ENG-1',
  project: 'web'
} as const

it('create resolves team, status, labels, assignee, project and parent in parallel and sends one issueCreate', async () => {
  const fake = fakeLinear()
  expect(await createIssue(fake.client, { ...FULL_CREATE, labels: ['bug', 'ui'] })).toEqual({
    id: 'ENG-9',
    url: urlOf('ENG-9')
  })
  expect(fake.maxInFlight()).toBe(7)
  expect(ops(fake.calls).filter((op) => MUTATIONS.includes(op))).toEqual(['CreateIssue'])
  expect(ops(fake.calls).at(-1)).toBe('CreateIssue')
  expect(sent(fake.calls.at(-1))).toEqual({
    input: {
      teamId: 'team-eng',
      title: 'Fix login',
      description: 'Steps',
      stateId: 'state-progress',
      priority: 2,
      assigneeId: 'user-ann',
      labelIds: ['label-bug', 'label-ui'],
      parentId: 'id-ENG-1',
      projectId: 'project-web'
    }
  })
})

it('each lookup filters by name with eqIgnoreCase on the server; users are active only, projects not archived', async () => {
  const fake = fakeLinear()
  await createIssue(fake.client, { ...FULL_CREATE, labels: ['bug'] })
  const team = { key: { eqIgnoreCase: 'eng' } }
  expect(sent(lookupOf(fake.calls, 'Team'))).toEqual({ filter: team })
  expect(sent(lookupOf(fake.calls, 'WorkflowState'))).toEqual({
    filter: { name: { eqIgnoreCase: 'in progress' }, team }
  })
  expect(sent(lookupOf(fake.calls, 'IssueLabel'))).toEqual({
    filter: { name: { eqIgnoreCase: 'bug' }, or: [{ team }, { team: { null: true } }] }
  })
  const ann = { eqIgnoreCase: 'ann' }
  expect(sent(lookupOf(fake.calls, 'User'))).toEqual({
    filter: { active: { eq: true }, or: [{ email: ann }, { displayName: ann }, { name: ann }] }
  })
  const project = lookupOf(fake.calls, 'Project')
  expect(sent(project)).toEqual({ filter: { name: { eqIgnoreCase: 'web' } } })
  expect(project?.query).toContain('includeArchived: false')
})

it('a name that matches nothing throws unknownName with up to 10 names containing it, and "and more" when hasNextPage', async () => {
  const labels = Array.from({ length: 12 }, (_, n) => ({
    id: `label-${n + 1}`,
    shown: `Bug ${n + 1}`,
    scope: null
  }))
  const fake = fakeLinear({ ...WORLD, IssueLabel: labels })
  await expect(
    createIssue(fake.client, { team: 'ENG', title: 'x', labels: ['bu'] })
  ).rejects.toThrow(
    t('linear.tools.unknownName', {
      kind: t('linear.tools.kindLabel'),
      name: 'bu',
      names:
        labels
          .slice(0, 10)
          .map(({ shown }) => shown)
          .join(', ') + t('linear.tools.andMore')
    })
  )
})

it('a name found only beyond the first 30 candidates resolves, because the lookup filters by it', async () => {
  const labels = Array.from({ length: 40 }, (_, n) => ({
    id: `label-${n + 1}`,
    shown: `Label ${n + 1}`,
    scope: null
  }))
  const fake = fakeLinear({ ...WORLD, IssueLabel: labels })
  await createIssue(fake.client, { team: 'ENG', title: 'x', labels: ['label 35'] })
  expect(sent(fake.calls.at(-1))).toMatchObject({ input: { labelIds: ['label-35'] } })
})

const UUID_A = '00000000-0000-4000-8000-00000000000a'
const UUID_B = '00000000-0000-4000-8000-00000000000b'

it('two projects or labels with one name throw ambiguousName with each id and scope; a retry with one id succeeds', async () => {
  const fake = fakeLinear({
    ...WORLD,
    Project: [
      { id: UUID_A, shown: 'Web', scope: { nodes: [{ key: 'ENG' }] } },
      { id: UUID_B, shown: 'Web', scope: { nodes: [{ key: 'OPS' }, { key: 'WEB' }] } }
    ],
    IssueLabel: [
      { id: UUID_A, shown: 'Bug', scope: { key: 'ENG' } },
      { id: UUID_B, shown: 'Bug', scope: null }
    ]
  })
  await expect(
    createIssue(fake.client, { team: 'ENG', title: 'x', project: 'web' })
  ).rejects.toThrow(
    t('linear.tools.ambiguousName', {
      kind: t('linear.tools.kindProject'),
      name: 'web',
      matches: `${UUID_A} (ENG); ${UUID_B} (OPS, WEB)`
    })
  )
  await expect(
    createIssue(fake.client, { team: 'ENG', title: 'x', labels: ['Bug'] })
  ).rejects.toThrow(
    t('linear.tools.ambiguousName', {
      kind: t('linear.tools.kindLabel'),
      name: 'Bug',
      matches: `${UUID_A} (ENG); ${UUID_B} (${t('linear.tools.scopeWorkspace')})`
    })
  )
  expect(ops(fake.calls)).not.toContain('CreateIssue')
  fake.calls.length = 0
  await createIssue(fake.client, { team: 'ENG', title: 'x', project: UUID_B, labels: [UUID_A] })
  expect(lookupOf(fake.calls, 'Project')).toBeUndefined()
  expect(sent(fake.calls.at(-1))).toMatchObject({
    input: { projectId: UUID_B, labelIds: [UUID_A] }
  })
})

it('a wrong team is reported before the status it hides', async () => {
  const fake = fakeLinear()
  await expect(
    createIssue(fake.client, { team: 'engg', title: 'x', status: 'progress' })
  ).rejects.toThrow(
    t('linear.tools.unknownName', { kind: t('linear.tools.kindTeam'), name: 'engg', names: 'ENG' })
  )
})

it('no mutation is sent after a failed resolve', async () => {
  const fake = fakeLinear()
  await expect(
    createIssue(fake.client, { ...FULL_CREATE, labels: ['bug'], status: 'Nope' })
  ).rejects.toThrow(t('linear.tools.kindStatus'))
  await expect(
    updateIssue(fake.client, { issue: 'ENG-7', title: 'x', project: 'Nope' })
  ).rejects.toThrow(t('linear.tools.kindProject'))
  expect(ops(fake.calls).filter((op) => MUTATIONS.includes(op))).toEqual([])
})

it('update sends only the given fields; addLabels and removeLabels map to added and removed ids; none clears parent and project', async () => {
  const labels = fakeLinear()
  await updateIssue(labels.client, {
    issue: 'eng-7',
    title: 'New title',
    addLabels: ['bug'],
    removeLabels: ['ui'],
    parent: 'none',
    project: 'none'
  })
  expect(ops(labels.calls)[0]).toBe('IssueOf')
  expect(labels.calls[0].variables).toEqual({ id: 'ENG-7' })
  expect(sent(lookupOf(labels.calls, 'IssueLabel'))).toMatchObject({
    filter: { or: [{ team: { id: { eq: ISSUE_TEAM } } }, { team: { null: true } }] }
  })
  expect(sent(labels.calls.at(-1))).toStrictEqual({
    id: 'id-ENG-7',
    input: {
      title: 'New title',
      addedLabelIds: ['label-bug'],
      removedLabelIds: ['label-ui'],
      parentId: null,
      projectId: null
    }
  })

  const status = fakeLinear()
  expect(
    await updateIssue(status.client, {
      issue: 'ENG-7',
      status: 'in progress',
      assignee: 'none',
      parent: 'ENG-1'
    })
  ).toEqual({ id: 'ENG-7', url: urlOf('ENG-7'), status: 'In Progress' })
  expect(sent(lookupOf(status.calls, 'WorkflowState'))).toMatchObject({
    filter: { team: { id: { eq: ISSUE_TEAM } } }
  })
  expect(sent(status.calls.at(-1))).toStrictEqual({
    id: 'id-ENG-7',
    input: { stateId: 'state-progress', assigneeId: null, parentId: 'id-ENG-1' }
  })

  const title = fakeLinear()
  await updateIssue(title.client, { issue: 'ENG-7', description: 'All of it' })
  expect(ops(title.calls)).toEqual(['UpdateIssue'])
  expect(sent(title.calls[0])).toStrictEqual({ id: 'ENG-7', input: { description: 'All of it' } })
})

it.each([{}, { addLabels: [] }, { removeLabels: [] }, { addLabels: [], removeLabels: [] }])(
  'update with no change %j throws nothingToChange without a call',
  async (fields) => {
    const fake = fakeLinear()
    await expect(updateIssue(fake.client, { issue: 'ENG-7', ...fields })).rejects.toThrow(
      t('linear.tools.nothingToChange')
    )
    expect(fake.calls).toEqual([])
  }
)

it('empty label lists alongside a title send only the title without a lookup', async () => {
  const fake = fakeLinear()
  await updateIssue(fake.client, {
    issue: 'ENG-7',
    title: 'New title',
    addLabels: [],
    removeLabels: []
  })
  expect(ops(fake.calls)).toEqual(['UpdateIssue'])
  expect(sent(fake.calls[0])).toStrictEqual({ id: 'ENG-7', input: { title: 'New title' } })
})

it.each([
  ['none', 0],
  ['urgent', 1],
  ['high', 2],
  ['medium', 3],
  ['low', 4]
] as const)('priority %s maps to %i', async (priority, value) => {
  const fake = fakeLinear()
  await createIssue(fake.client, { team: UUID_A, title: 'x', priority })
  expect(sent(fake.calls.at(-1))).toStrictEqual({
    input: { teamId: UUID_A, title: 'x', priority: value }
  })
})

it('comment sends body and parentId; relate maps blocked_by by swapping and duplicate_of to duplicate; self is refused', async () => {
  const fake = fakeLinear()
  expect(
    await addComment(fake.client, { issue: 'eng-7', body: 'Done', replyTo: UUID_A }, noFiles)
  ).toEqual({
    id: 'comment-1',
    url: `${urlOf('ENG-7')}#c1`
  })
  expect(sent(fake.calls.at(-1))).toStrictEqual({
    input: { issueId: 'ENG-7', body: 'Done', parentId: UUID_A }
  })

  const relate = async (type: z.output<typeof relateShape.type>): Promise<unknown> => {
    const result = await relateIssues(fake.client, { issue: 'ENG-7', type, other: 'eng-8' })
    expect(result).toEqual({ id: 'relation-1', url: urlOf('ENG-7') })
    return sent(fake.calls.at(-1))
  }
  expect(await relate('blocks')).toEqual({
    input: { issueId: 'ENG-7', relatedIssueId: 'ENG-8', type: 'blocks' }
  })
  expect(await relate('blocked_by')).toEqual({
    input: { issueId: 'ENG-8', relatedIssueId: 'ENG-7', type: 'blocks' }
  })
  expect(await relate('related')).toEqual({
    input: { issueId: 'ENG-7', relatedIssueId: 'ENG-8', type: 'related' }
  })
  expect(await relate('duplicate_of')).toEqual({
    input: { issueId: 'ENG-7', relatedIssueId: 'ENG-8', type: 'duplicate' }
  })

  fake.calls.length = 0
  await expect(
    relateIssues(fake.client, { issue: 'eng-7', type: 'related', other: 'ENG-7' })
  ).rejects.toThrow(t('linear.tools.sameIssue'))
  await expect(
    relateIssues(fake.client, { issue: 'ENG-7', type: 'related', other: 'nope' })
  ).rejects.toThrow(t('linear.tools.badIssue'))
  expect(fake.calls).toEqual([])
})

it('attach refuses http and URLs over 2048 characters; it sends attachmentLinkURL', async () => {
  const fake = fakeLinear()
  const base = 'https://github.com/acme/repo/pull/1?'
  for (const url of [
    'http://github.com/acme/repo/pull/1',
    base + 'a'.repeat(LINK_MAX - base.length + 1),
    'not a url'
  ])
    await expect(attachLink(fake.client, { issue: 'ENG-7', url })).rejects.toThrow(
      t('linear.tools.linkInvalid', { max: LINK_MAX })
    )
  expect(fake.calls).toEqual([])
  const url = base + 'a'.repeat(LINK_MAX - base.length)
  expect(await attachLink(fake.client, { issue: 'eng-7', url, title: 'PR #1' })).toEqual({
    id: 'attachment-1',
    url
  })
  expect(fake.calls[0].query).toContain('attachmentLinkURL(')
  expect(sent(fake.calls[0])).toStrictEqual({ issueId: 'ENG-7', url, title: 'PR #1' })
})

it('title, body, label and link caps are enforced', async () => {
  expect([TITLE_MAX, TEXT_MAX, LABELS_MAX, LINK_MAX]).toEqual([255, 65_000, 20, 2048])
  const create = z.object(createShape)
  const fits = { team: 'ENG', title: 'x'.repeat(TITLE_MAX) }
  expect(create.safeParse(fits).success).toBe(true)
  expect(create.safeParse({ ...fits, title: '' }).success).toBe(false)
  expect(create.safeParse({ ...fits, title: 'x'.repeat(TITLE_MAX + 1) }).success).toBe(false)
  expect(create.safeParse({ ...fits, description: 'x'.repeat(TEXT_MAX) }).success).toBe(true)
  expect(create.safeParse({ ...fits, description: 'x'.repeat(TEXT_MAX + 1) }).success).toBe(false)
  expect(create.safeParse({ ...fits, labels: Array(LABELS_MAX).fill('Bug') }).success).toBe(true)
  expect(create.safeParse({ ...fits, labels: Array(LABELS_MAX + 1).fill('Bug') }).success).toBe(
    false
  )
  const update = z.object(updateShape)
  expect(update.safeParse({ issue: 'ENG-7', title: 'x'.repeat(TITLE_MAX + 1) }).success).toBe(false)
  expect(update.safeParse({ issue: 'ENG-7', description: 'x'.repeat(TEXT_MAX + 1) }).success).toBe(
    false
  )
  expect(
    update.safeParse({ issue: 'ENG-7', addLabels: Array(LABELS_MAX + 1).fill('B') }).success
  ).toBe(false)
  expect(
    update.safeParse({ issue: 'ENG-7', removeLabels: Array(LABELS_MAX + 1).fill('B') }).success
  ).toBe(false)
  const fake = fakeLinear()
  await expect(
    updateIssue(fake.client, {
      issue: 'ENG-7',
      addLabels: Array(LABELS_MAX - 1).fill('Bug'),
      removeLabels: ['UI', 'UI']
    })
  ).rejects.toThrow(t('linear.tools.tooManyLabels', { max: LABELS_MAX }))
  expect(fake.calls).toEqual([])
  const comment = z.object(commentShape)
  expect(comment.safeParse({ issue: 'ENG-7', body: 'x'.repeat(TEXT_MAX) }).success).toBe(true)
  expect(comment.safeParse({ issue: 'ENG-7', body: 'x'.repeat(TEXT_MAX + 1) }).success).toBe(false)
  expect(comment.safeParse({ issue: 'ENG-7', body: '' }).success).toBe(false)
  expect(comment.safeParse({ issue: 'ENG-7', body: 'x', replyTo: 'c-0' }).success).toBe(false)
})

it('a mutation whose reply is lost after it was sent throws LinearWriteUnknown; a lookup that fails throws LinearUnavailable', async () => {
  const lost = fakeLinear(WORLD, (op) =>
    MUTATIONS.includes(op) ? new LinearUnavailable() : undefined
  )
  await expect(
    addComment(lost.client, { issue: 'ENG-7', body: 'x' }, noFiles)
  ).rejects.toBeInstanceOf(LinearWriteUnknown)
  await expect(createIssue(lost.client, { team: 'ENG', title: 'x' })).rejects.toBeInstanceOf(
    LinearWriteUnknown
  )
  const down = fakeLinear(WORLD, (op) => (op === 'Resolve' ? new LinearUnavailable() : undefined))
  const failure = createIssue(down.client, { team: 'ENG', title: 'x' })
  await expect(failure).rejects.toBeInstanceOf(LinearUnavailable)
  await expect(failure).rejects.not.toBeInstanceOf(LinearWriteUnknown)
  expect(ops(down.calls)).not.toContain('CreateIssue')
})
