import { createServer, type Server } from 'node:http'
import { realpathSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import { defaultState } from '../src/main/store'
import type { LinearStage } from '../src/shared/orchestrator/linear-work'
import { t } from '../src/renderer/src/strings/t'
import { fixtureGitEnv, runGit } from '../tests/fixtures/git'
import { close, launch, openOrchestrator, openRecentlyDone, type Launched } from './launch'

// The fake builder runs what follows SH in the ticket's title in its worktree, here committing one
// file, so the task has work for Accept to merge.
const ISSUE_TITLE =
  "SH printf 'hello\\n' > hello.txt && git add hello.txt && git commit -qm 'Add hello'"
const EMPTY_TITLE = "SH echo 'The README already says hello'"
const SECRET_REF = 'molylab:linear-e2e'
const STATES = [
  { id: 'todo', name: 'Todo', type: 'unstarted' },
  { id: 'doing', name: 'In Progress', type: 'started' },
  { id: 'review', name: 'In Review', type: 'started' },
  { id: 'done', name: 'Done', type: 'completed' }
]

interface FakeLinear {
  server: Server
  endpoint: string
  status: () => string
  // Settles once Linear has recorded a comment with exactly this body.
  commented: (body: string) => Promise<void>
  moves: string[]
  comments: string[]
}

async function startFakeLinear(title: string): Promise<FakeLinear> {
  let state = STATES[0]
  const moves: string[] = []
  const comments: string[] = []
  const waiting: { body: string; resolve: () => void }[] = []
  const issue = (): object => ({
    identifier: 'ENG-7',
    title,
    url: 'https://linear.app/acme/issue/ENG-7/add-a-hello-file',
    state,
    children: { nodes: [] }
  })
  const reply = (
    op: string | undefined,
    variables: { stateId?: string; input?: { body?: string } }
  ): object | null => {
    switch (op) {
      case 'ReadyIssues':
        return { issues: { nodes: state.type === 'unstarted' ? [issue()] : [] } }
      case 'TicketStates':
        return { issues: { nodes: [issue()] } }
      case 'TeamStates':
        return { issue: { team: { states: { nodes: STATES } } } }
      case 'MoveIssue':
        state = STATES.find(({ id }) => id === variables.stateId) ?? state
        moves.push(state.name)
        return { issueUpdate: { success: true } }
      case 'Comment':
        comments.push(variables.input?.body ?? '')
        for (const waiter of waiting) if (waiter.body === variables.input?.body) waiter.resolve()
        return { commentCreate: { comment: { id: 'c', url: 'u' } } }
      default:
        return null
    }
  }
  const server = createServer((request, response) => {
    let body = ''
    request.on('data', (chunk: Buffer) => (body += chunk.toString()))
    request.on('end', () => {
      const { query, variables } = JSON.parse(body) as {
        query: string
        variables: { stateId?: string; input?: { body?: string } }
      }
      const op = /(?:query|mutation) (\w+)/.exec(query)?.[1]
      response.setHeader('Content-Type', 'application/json')
      response.end(JSON.stringify({ data: reply(op, variables) }))
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('fake Linear did not start')
  return {
    server,
    endpoint: `http://127.0.0.1:${address.port}/graphql`,
    status: () => state.name,
    commented: (body) =>
      comments.includes(body)
        ? Promise.resolve()
        : new Promise((resolve) => waiting.push({ body, resolve })),
    moves,
    comments
  }
}

function launchWithLinear(fake: FakeLinear): Promise<Launched> {
  return launch(async (dir) => {
    const state = defaultState()
    const space = state.spaces[0]
    space.identity.commitName = 'Fixture'
    space.identity.commitEmail = 'fixture@users.noreply.github.com'
    space.identity.linearAccountId = 'linear'
    state.linearAccounts.push({
      id: 'linear',
      label: 'Work',
      email: null,
      secretRef: SECRET_REF,
      createdAt: '2026-01-01T00:00:00Z'
    })
    state.projects.push({
      id: 'project',
      spaceId: space.id,
      name: 'notes-app',
      slug: 'notes-app',
      repoPath: realpathSync(join(dir, 'notes-app')),
      secrets: [],
      overrides: {}
    })
    await mkdir(join(dir, 'user-data'), { recursive: true })
    await writeFile(join(dir, 'user-data', 'state.json'), JSON.stringify(state))
    await writeFile(
      join(dir, 'user-data', 'test-secrets.json'),
      JSON.stringify({ [JSON.stringify([SECRET_REF, 'header'])]: 'lin_api_e2e' })
    )
    return { MOLY_LINEAR_ENDPOINT: fake.endpoint }
  })
}

const comment = (stage: LinearStage, title: string): string =>
  t(`orchestrator.linear.comment.${stage}`, { title })

test('a labelled Linear issue becomes a task, and its status follows the task until it is in main', async () => {
  const fake = await startFakeLinear(ISSUE_TITLE)
  const launched = await launchWithLinear(fake)
  const { page, dir, repo } = launched
  const env = fixtureGitEnv(dir)
  try {
    await openOrchestrator(page)
    const row = page
      .getByRole('region', { name: t('orchestrator.tasks'), exact: true })
      .locator('[data-orchestrator-task]')
      .filter({ has: page.getByRole('button', { name: ISSUE_TITLE, exact: true }) })
    const accept = row.getByRole('button', { name: t('orchestrator.accept'), exact: true })
    await test.step('Linear acknowledges the ready status and comment', () =>
      fake.commented(comment('ready', ISSUE_TITLE)))
    expect(fake.moves).toEqual(['In Progress', 'In Review'])
    expect(fake.status()).toBe('In Review')
    await expect(accept).toBeVisible()

    await accept.click()
    await test.step('Linear acknowledges the merged status and comment', () =>
      fake.commented(comment('merged', ISSUE_TITLE)))
    expect(fake.status()).toBe('Done')
    expect(fake.moves).toEqual(['In Progress', 'In Review', 'Done'])
    expect(await runGit(env, repo, 'ls-tree', '--name-only', 'HEAD', 'hello.txt')).toBe('hello.txt')
    await openRecentlyDone(page)
    await expect(row.getByText(t('orchestrator.mergedBy.author'), { exact: true })).toBeVisible()
    expect(fake.comments).toEqual([
      comment('building', ISSUE_TITLE),
      comment('ready', ISSUE_TITLE),
      comment('merged', ISSUE_TITLE)
    ])
    expect(await runGit(env, repo, 'log', '-1', '--format=%s', 'HEAD^2')).toBe('Add hello')
  } finally {
    await close(launched)
    fake.server.close()
  }
})

test('a Linear ticket whose builder commits nothing stays open until the author closes it as done', async () => {
  const fake = await startFakeLinear(EMPTY_TITLE)
  const launched = await launchWithLinear(fake)
  const { page, dir, repo } = launched
  const env = fixtureGitEnv(dir)
  const taskBranch = (): Promise<string> =>
    runGit(env, repo, 'branch', '--list', '--format=%(refname:short)', 'eng-7-*')
  try {
    await test.step('Linear acknowledges the ready status and comment', () =>
      fake.commented(comment('ready', EMPTY_TITLE)))
    const main = await runGit(env, repo, 'rev-parse', 'main')
    await page
      .getByRole('group', { name: t('sidebar.boardAndSpaces') })
      .getByRole('button', { name: new RegExp(`^${t('sidebar.boardAll')}`) })
      .click()
    const card = page
      .getByRole('region', { name: t('board.needsYou') })
      .getByRole('article', { name: t('orchestrator.noChange.label', { title: EMPTY_TITLE }) })
    // The fake builder's whole reply to SH, as one line.
    const reason = 'exit: 0 stdout: The README already says hello stderr:'
    await expect(card).toContainText(
      t('orchestrator.noChange.line', { title: EMPTY_TITLE, reason })
    )
    await expect(
      card.getByRole('button', { name: t('orchestrator.noChange.sendBack'), exact: true })
    ).toBeVisible()
    expect(fake.moves).toEqual(['In Progress', 'In Review'])
    expect(fake.status()).toBe('In Review')
    expect(await taskBranch()).toBe('eng-7-sh-echo-the-readme-already-says-hello')

    const closed = t('orchestrator.linear.comment.closedUnchanged', { reason })
    await card.getByRole('button', { name: t('orchestrator.noChange.close'), exact: true }).click()
    await test.step('Linear acknowledges the done status and closing comment', () =>
      fake.commented(closed))
    expect(fake.status()).toBe('Done')
    expect(fake.moves).toEqual(['In Progress', 'In Review', 'Done'])
    expect(fake.comments).toEqual([
      comment('building', EMPTY_TITLE),
      comment('ready', EMPTY_TITLE),
      closed
    ])
    await expect(card).toHaveCount(0)
    expect(await runGit(env, repo, 'rev-parse', 'main')).toBe(main)
    await expect.poll(taskBranch).toBe('')
  } finally {
    await close(launched)
    fake.server.close()
  }
})
