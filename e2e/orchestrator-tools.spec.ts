import { realpathSync } from 'node:fs'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import { defaultState } from '../src/main/store'
import { newOrchestrator } from '../src/shared/orchestrator/state'
import { t } from '../src/renderer/src/strings/t'
import { fixtureGitEnv, runGit } from '../tests/fixtures/git'
import { ask, close, launch, openOrchestrator, seedOrchestrator, TURN } from './launch'

const tool = (name: string, args: object): string => `MOLY_TOOL ${name} ${JSON.stringify(args)}`

async function seedProject(dir: string): Promise<void> {
  const state = defaultState()
  state.projects.push({
    id: 'project',
    spaceId: state.spaces[0].id,
    name: 'notes-app',
    slug: 'notes-app',
    repoPath: realpathSync(join(dir, 'notes-app')),
    secrets: [],
    overrides: {}
  })
  await mkdir(join(dir, 'user-data'), { recursive: true })
  await writeFile(join(dir, 'user-data', 'state.json'), JSON.stringify(state))
}

test('the orchestrator agent adds a goal and puts its task aside through its tools, and the page follows', async () => {
  const launched = await launch(seedProject)
  const { page } = launched
  const row = page
    .getByRole('region', { name: t('orchestrator.tasks'), exact: true })
    .getByRole('listitem')
  try {
    await openOrchestrator(page)
    // The planner makes the goal one task whose builder holds its turn, so the task stays
    // building until it is put aside.
    await ask(page, tool('add_goal', { goal: 'HOLD' }), /tool:add_goal:.*"plan":"being planned"/)
    await expect(row.getByText(t('orchestrator.word.building'), { exact: true })).toBeVisible()

    const { tasks, sessionId } = await page.evaluate(() => window.moly.getOrchestrator('project'))
    await ask(
      page,
      tool('put_aside_task', { task: tasks[0].id }),
      /tool:put_aside_task:.*"state":"put aside by the author while it was building"/
    )
    await page.getByRole('button', { name: `${t('orchestrator.section.putAside')} 1` }).click()
    await expect(row).toHaveCount(1)
    await expect(row).toContainText(t('orchestrator.aside.by.author'))
    const after = await page.evaluate(() => window.moly.getOrchestrator('project'))
    expect(after.tasks).toMatchObject([{ step: 'building', status: 'put-aside' }])
    expect(after.sessionId).toBe(sessionId)
  } finally {
    await close(launched)
  }
})

test('the author starts, stops and reruns the full run from chat without another session', async () => {
  const launched = await launch(async (dir) => {
    await seedProject(dir)
    const repo = join(dir, 'notes-app')
    await writeFile(
      join(repo, 'full-run.cjs'),
      `require('node:fs').writeFileSync(${JSON.stringify(join(dir, 'full-run.started'))}, 'started'); setInterval(() => {}, 1000)\n`
    )
    const env = fixtureGitEnv(dir)
    await runGit(env, repo, 'add', '.')
    await runGit(env, repo, 'commit', '-qm', 'Add full run')
    const orchestrator = newOrchestrator('project', [])
    await seedOrchestrator(dir, {
      ...orchestrator,
      settings: { ...orchestrator.settings, fullRunCommand: 'node full-run.cjs' }
    })
  })
  const { page, dir } = launched
  try {
    await openOrchestrator(page)
    await ask(page, 'run all tests again', /tool:run_full_run:.*"running":\{"commit"/)
    const before = await page.evaluate(() => window.moly.getState())
    const row = page.getByRole('region', { name: t('orchestrator.allTests.label'), exact: true })
    for (let run = 0; run < 2; run++) {
      if (run > 0)
        await ask(page, 'run all tests again', /tool:run_full_run:.*"running":\{"commit"/)
      // The running line gives way to live progress once the run reports; Stop shows in both.
      await expect(
        row.getByRole('button', { name: t('orchestrator.allTests.stop'), exact: true })
      ).toBeVisible(TURN)
      await expect
        .poll(() => readFile(join(dir, 'full-run.started'), 'utf8').catch(() => ''), TURN)
        .toBe('started')
      const running = await page.evaluate(() => window.moly.getOrchestrator('project'))

      await ask(page, 'stop the full run', /tool:stop_full_run:.*"running":null/)
      await expect(row).toContainText(t('orchestrator.allTests.stopped'))
      await expect(
        row.getByRole('button', { name: t('orchestrator.allTests.runAgain'), exact: true })
      ).toBeVisible()
      const stopped = await page.evaluate(() => window.moly.getOrchestrator('project'))
      expect(stopped.fullRun).toMatchObject({
        running: null,
        stopped: running.fullRun.running?.commit,
        last: null
      })
      expect(stopped.goals).toEqual([])
      expect(stopped.sessionId).toBe(running.sessionId)
      await rm(join(dir, 'full-run.started'))
    }
    const after = await page.evaluate(() => window.moly.getState())
    expect(after.sessions.map(({ id }) => id)).toEqual(before.sessions.map(({ id }) => id))
  } finally {
    await close(launched)
  }
})
