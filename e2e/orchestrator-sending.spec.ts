import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, test, type Locator, type Page } from '@playwright/test'
import { READY_BRANCH } from '../src/shared/orchestrator/landing'
import { t } from '../src/renderer/src/strings/t'
import { fixtureGitEnv, runGit } from '../tests/fixtures/git'
import { ghCalls, launchGithubProject, listing, pullNode } from './github-fixture'
import { close, openOrchestrator } from './launch'
import { tool } from './skill-flow-fixture'

// The fake planner makes one task of each goal's line; its builder runs what follows SH.
const NOTES = "SH printf 'notes\\n' > notes.txt && git add notes.txt && git commit -qm 'Add notes'"
const TAGS = "SH printf 'tags\\n' > tags.txt && git add tags.txt && git commit -qm 'Add tags'"
const WAIT = { timeout: 40_000 }

// The value gh was given after a flag.
function flag(argv: string[], name: string): string {
  const at = argv.indexOf(name)
  if (at === -1 || at + 1 >= argv.length) throw new Error(`gh got no ${name}: ${argv.join(' ')}`)
  return argv[at + 1]
}

async function say(page: Page, text: string): Promise<void> {
  const composer = page.getByRole('textbox', { name: t('chat.composerLabel') })
  await composer.fill(text)
  await composer.press('Enter')
}

const taskRow = (page: Page, title: string): Locator =>
  page
    .getByRole('region', { name: t('orchestrator.tasks'), exact: true })
    .getByRole('listitem', { name: title })

const line = (page: Page, text: string): Locator => page.getByText(text, { exact: true })

async function acceptWhenReady(page: Page, title: string): Promise<void> {
  const accept = taskRow(page, title).getByRole('button', {
    name: t('orchestrator.accept'),
    exact: true
  })
  await expect(accept).toBeVisible(WAIT)
  await accept.click()
  await expect(
    line(page, t('orchestrator.line.accepted', { title, where: t('orchestrator.landed.ready') }))
  ).toBeVisible(WAIT)
}

test('asked in the chat, the orchestrator sends two accepted tasks as one pull request and merges it on the author’s word', async () => {
  // Two builds, and a GitHub read that waits out the gap between reads after a turn.
  test.setTimeout(180_000)
  const launched = await launchGithubProject({ sendEachTask: false })
  const { page, repo, dir, fixture } = launched
  const { remote, log, pulls } = fixture
  const env = fixtureGitEnv(dir)
  try {
    const githubMain = await runGit(env, remote, 'rev-parse', 'refs/heads/main')

    await openOrchestrator(page)
    await say(page, tool('add_goal', { goal: NOTES }))
    await acceptWhenReady(page, NOTES)
    await say(page, tool('add_goal', { goal: TAGS }))
    await acceptWhenReady(page, TAGS)
    // Accepted work waits on this Mac: main here and on GitHub has not moved.
    expect(await runGit(env, repo, 'rev-parse', 'main')).toBe(githubMain)
    expect(await runGit(env, repo, 'show', `${READY_BRANCH}:tags.txt`)).toBe('tags')

    // Work goes to GitHub only once the full run passed or found nothing to run on its commit.
    const ready = await runGit(env, repo, 'rev-parse', READY_BRANCH)
    await expect
      .poll(
        async () =>
          (await page.evaluate(() => window.moly.getOrchestrator('project'))).fullRun.last,
        WAIT
      )
      .toMatchObject({ result: 'nothing-to-run', commit: ready })
    const { tasks } = await page.evaluate(() => window.moly.getOrchestrator('project'))
    const ids = [NOTES, TAGS].map((title) => {
      const task = tasks.find((candidate) => candidate.title === title)
      if (!task) throw new Error(`No task ${title}`)
      return task.id
    })
    const home = await page.evaluate(async () =>
      (await window.moly.getState()).tasks.find((task) => task.orchestratorHome)
    )
    if (!home) throw new Error('No orchestrator home')
    // The orchestrator agent proposes a split on the request, opens one pull request when the
    // author answers "one", and merges only when the author asks.
    await writeFile(
      join(home.worktreePath, 'fake-replies.json'),
      JSON.stringify([
        { when: "today's work", text: tool('propose_pull_requests', {}) },
        { when: 'One pull request', text: tool('open_pull_requests', { split: [ids] }) },
        { when: 'Please merge', text: tool('merge_pull_request', { pull: 1 }) }
      ])
    )

    await say(page, "Open a pull request on GitHub with today's work")
    await expect(page.getByText(/tool:propose_pull_requests:\{"pullRequests"/)).toBeVisible(WAIT)
    await say(page, 'One pull request, please')
    await expect(page.getByText(/tool:open_pull_requests:\{"opened"/)).toBeVisible(WAIT)

    const created = (await ghCalls(log)).filter(
      ([command, sub]) => `${command} ${sub}` === 'pr create'
    )
    expect(created).toHaveLength(1)
    const branch = flag(created[0], '--head')
    expect(branch.startsWith(`${READY_BRANCH}-`)).toBe(true)
    expect(flag(created[0], '--base')).toBe('main')
    const head = await runGit(env, remote, 'rev-parse', `refs/heads/${branch}`)
    for (const file of ['notes.txt', 'tags.txt'])
      expect(await runGit(env, remote, 'cat-file', '-t', `${head}:${file}`)).toBe('blob')
    expect(await runGit(env, remote, 'rev-parse', 'refs/heads/main')).toBe(githubMain)

    // GitHub's checks pass on the pull request; the read after the turn sees it.
    await writeFile(pulls, listing([pullNode(branch, head, 'SUCCESS')]))
    await expect(line(page, t('orchestrator.line.sentPassed', { number: 1 }))).toBeVisible(WAIT)
    // Green checks merge nothing until the author asks.
    expect(
      (await ghCalls(log)).filter(([command, sub]) => `${command} ${sub}` === 'pr merge')
    ).toEqual([])
    expect(await runGit(env, remote, 'rev-parse', 'refs/heads/main')).toBe(githubMain)

    await say(page, 'Please merge it')
    const titles = new Intl.ListFormat('en', { type: 'conjunction' }).format([NOTES, TAGS])
    await expect(
      line(
        page,
        t('orchestrator.line.sentMerged.many', {
          number: 1,
          titles,
          where: t('orchestrator.landed.pull')
        })
      )
    ).toBeVisible(WAIT)
    expect(await runGit(env, remote, 'rev-parse', 'refs/heads/main')).toBe(head)
    expect(await runGit(env, repo, 'rev-parse', 'main')).toBe(head)
    // Every sent task left the ready-to-send branch, so it is gone.
    await expect(runGit(env, repo, 'rev-parse', '--verify', READY_BRANCH)).rejects.toThrow()
  } finally {
    await close(launched)
  }
})
