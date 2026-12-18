export interface LinearCommentFixture {
  id: string
  body: string
  author?: string | null
  replyTo?: string
}

export function linearComments(comments: LinearCommentFixture[], hasNextPage = false): unknown {
  return {
    edges: comments.map((comment) => ({
      cursor: `cursor-${comment.id}`,
      node: {
        id: comment.id,
        body: comment.body,
        createdAt: '2026-11-01T00:00:00.000Z',
        user: comment.author === null ? null : { name: comment.author ?? 'Ann' },
        parent: comment.replyTo ? { id: comment.replyTo } : null
      }
    })),
    pageInfo: { hasNextPage }
  }
}

const page = (nodes: unknown[], hasNextPage = false): unknown => ({
  nodes,
  pageInfo: { hasNextPage }
})

export function linearIssue(patch: Record<string, unknown> = {}): unknown {
  return {
    identifier: 'ENG-7',
    url: 'https://linear.app/acme/issue/ENG-7/fix-login',
    title: 'Fix login',
    branchName: 'ann/eng-7-fix-login',
    createdAt: '2026-10-01T00:00:00.000Z',
    updatedAt: '2026-11-01T00:00:00.000Z',
    priorityLabel: 'High',
    description: 'See ![shot](https://uploads.linear.app/a/shot.png)',
    state: { name: 'In Progress', type: 'started' },
    team: { key: 'ENG', name: 'Engineering' },
    assignee: { name: 'Ann' },
    creator: { name: 'Bob' },
    project: null,
    parent: { identifier: 'ENG-1', title: 'Auth' },
    labels: page([{ name: 'Bug' }]),
    children: page([{ identifier: 'ENG-8', title: 'Tests', state: { name: 'Todo' } }], true),
    relations: page([
      { type: 'blocks', relatedIssue: { identifier: 'ENG-9', title: 'Release' } },
      { type: 'duplicate', relatedIssue: { identifier: 'ENG-2', title: 'Old login' } }
    ]),
    inverseRelations: page([
      { type: 'blocks', issue: { identifier: 'ENG-3', title: 'Schema' } },
      { type: 'duplicate', issue: { identifier: 'ENG-4', title: 'Same' } },
      { type: 'similar', issue: { identifier: 'ENG-5', title: 'Alike' } }
    ]),
    attachments: page([{ title: 'PR 12', url: 'https://github.com/acme/app/pull/12' }], true),
    comments: linearComments([
      { id: 'c2', body: 'Newer [log](https://uploads.linear.app/a/log.txt)', replyTo: 'c1' },
      { id: 'c1', body: 'Older', author: null }
    ]),
    ...patch
  }
}
