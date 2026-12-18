import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import { defaultState } from '../src/main/store'
import { t } from '../src/renderer/src/strings/t'
import { fixtureGitEnv, runGit } from '../tests/fixtures/git'
import { close, launch, openSpace, seedStartAccount } from './launch'
import { fixtureBin, fixturePath } from './host'

interface Worktree {
  sessionId: string
  branch: string
}

async function seed(dir: string, o: { githubAccount: boolean }): Promise<void> {
  const repo = join(dir, 'notes-app')
  await runGit(
    fixtureGitEnv(dir),
    repo,
    'remote',
    'add',
    'origin',
    'https://github.com/acme/notes-app.git'
  )
  const state = defaultState()
  if (o.githubAccount) {
    const ghConfigDir = join(dir, 'gh', 'test-login')
    await mkdir(ghConfigDir, { recursive: true })
    await writeFile(join(ghConfigDir, '.stub-token'), 'fake-token\n')
    state.githubAccounts.push({
      id: 'github',
      login: 'test-login',
      ghConfigDir,
      createdAt: '2026-01-01T00:00:00.000Z'
    })
    state.spaces[0].identity.githubAccountId = 'github'
  }
  await seedStartAccount(dir, state)
}

async function createWorktrees(page: Page, titles: string[]): Promise<Worktree[]> {
  return page.evaluate(async (titles) => {
    const picked = await window.moly.pickRepo()
    if (!picked) throw new Error('Missing fixture repository')
    const state = await window.moly.getState()
    const project = await window.moly.addProject({
      repoPath: picked.repoPath,
      spaceId: state.spaces[0].id
    })
    const created: Worktree[] = []
    for (const title of titles) {
      const { session, task } = await window.moly.createTask({
        projectId: project.id,
        title,
        agent: 'claude'
      })
      created.push({ sessionId: session.id, branch: task.branch })
    }
    return created
  }, titles)
}

function pullNode(o: {
  number: number
  branch: string
  mergeable?: string
  failed?: number
  unresolved?: number
}): unknown {
  const failed = Array.from({ length: o.failed ?? 0 }, () => ({
    __typename: 'CheckRun',
    status: 'COMPLETED',
    conclusion: 'FAILURE'
  }))
  return {
    number: o.number,
    url: `https://github.com/acme/notes-app/pull/${o.number}`,
    updatedAt: '2026-11-16T09:00:00Z',
    isDraft: false,
    isCrossRepository: false,
    headRefName: o.branch,
    headRefOid: 'a'.repeat(40),
    baseRefName: 'main',
    mergeable: o.mergeable ?? 'MERGEABLE',
    reviewDecision: null,
    author: { login: 'test-login' },
    reviewRequests: { nodes: [] },
    reviewThreads: {
      nodes: Array.from({ length: o.unresolved ?? 0 }, () => ({ isResolved: false }))
    },
    commits: {
      nodes: [
        {
          commit: {
            statusCheckRollup: {
              contexts: {
                nodes: [
                  ...failed,
                  { __typename: 'CheckRun', status: 'COMPLETED', conclusion: 'SUCCESS' }
                ]
              }
            }
          }
        }
      ]
    }
  }
}

async function openBoard(page: Page): Promise<void> {
  await page
    .getByRole('group', { name: t('sidebar.boardAndSpaces') })
    .getByRole('button', { name: new RegExp(`^${t('sidebar.boardAll')}`) })
    .click()
}

// One turn ends, which reads the repository; the other stays running, so its worktree shows
// under Running.
async function startWork(page: Page, ending: Worktree, running: Worktree): Promise<void> {
  await page.evaluate(
    async ([ending, running]) => {
      await window.moly.sendPrompt(ending, 'hello')
      await window.moly.sendPrompt(running, 'HOLD')
    },
    [ending.sessionId, running.sessionId]
  )
}

test('a worktree header shows its pull request, and a clash goes to its agent from Needs you', async () => {
  let pulls = ''
  const launched = await launch(async (dir) => {
    await seed(dir, { githubAccount: true })
    pulls = join(dir, 'pulls.json')
    return {
      MOLY_RESOLVING_SHELL_ENV: '1',
      STUB_GH_PULLS: pulls,
      PATH: fixturePath([fixtureBin()])
    }
  })
  const { page } = launched
  try {
    const [checkout, exporter] = await createWorktrees(page, ['Checkout redesign', 'Order export'])
    await writeFile(
      pulls,
      JSON.stringify({
        data: {
          viewer: { login: 'test-login' },
          repository: {
            pullRequests: {
              nodes: [
                pullNode({ number: 409, branch: checkout.branch, failed: 2, unresolved: 3 }),
                pullNode({ number: 398, branch: exporter.branch, mergeable: 'CONFLICTING' })
              ]
            }
          }
        }
      })
    )
    await startWork(page, exporter, checkout)
    await openBoard(page)

    const running = page.getByRole('region', { name: t('board.runningTitle') })
    const header = running.getByRole('region', { name: 'Checkout redesign' }).getByRole('heading')
    await expect(header).toContainText(t('pullRequests.number', { number: 409 }))
    await expect(header).toContainText('2 automatic checks failed · 3 comments to answer')

    const needsYou = page.getByRole('region', { name: t('board.needsYou') })
    const clash = needsYou.getByRole('listitem').filter({ hasText: '#398' })
    await expect(clash).toContainText('Order export')
    await expect(clash).toContainText(t('pullRequests.cantMerge', { base: 'main' }))
    const agent = await page.evaluate(
      async (id) =>
        (await window.moly.getState()).sessions.find((session) => session.id === id)?.name,
      exporter.sessionId
    )
    if (!agent) throw new Error('Missing the worktree agent')
    await clash.getByRole('button', { name: t('pullRequests.fix', { agent }) }).click()
    await expect(
      clash.getByRole('button', { name: t('pullRequests.asked', { agent }) })
    ).toBeDisabled()

    await openSpace(page, 'Default')
    await page
      .getByRole('navigation', { name: t('sidebar.label') })
      .getByRole('button', { name: 'Order export', exact: true })
      .click()
    await expect(page.getByRole('region', { name: t('chat.transcript') })).toContainText(
      'Pull request #398 (https://github.com/acme/notes-app/pull/398)'
    )
  } finally {
    await close(launched)
  }
})

test('a missing gh shows its line on the worktree', async () => {
  const launched = await launch(async (dir) => {
    await seed(dir, { githubAccount: false })
    return {
      MOLY_RESOLVING_SHELL_ENV: '1',
      PATH: fixturePath()
    }
  })
  const { page } = launched
  try {
    const [running, ending] = await createWorktrees(page, ['Checkout redesign', 'Order export'])
    await startWork(page, ending, running)
    await openBoard(page)
    await expect(
      page
        .getByRole('region', { name: t('board.runningTitle') })
        .getByRole('region', { name: 'Checkout redesign' })
        .getByRole('heading')
    ).toContainText(t('pullRequests.ghMissing'))
  } finally {
    await close(launched)
  }
})
