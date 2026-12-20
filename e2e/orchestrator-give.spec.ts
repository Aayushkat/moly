import { realpathSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, test, type Locator } from '@playwright/test'
import { defaultState } from '../src/main/store'
import { t } from '../src/renderer/src/strings/t'
import { askMe, close, launch, openOrchestrator } from './launch'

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

test("a session hands its work to the project's orchestrator, whose planner plans it", async () => {
  const launched = await launch(seedProject)
  const { page } = launched
  try {
    await openOrchestrator(page)
    await askMe(page)

    // The fake agent calls the tool it is told to; the fake planner makes one task per line.
    const call = `MOLY_TOOL give_to_orchestrator ${JSON.stringify({
      title: 'Finish notes',
      details: 'Add search'
    })}`
    const sessionId = await page.evaluate(async (prompt) => {
      const { session } = await window.moly.createTask({
        projectId: 'project',
        title: 'Notes work',
        agent: 'claude'
      })
      await window.moly.sendPrompt(session.id, prompt)
      return session.id
    }, call)

    const plan: Locator = page.getByRole('list', {
      name: t('orchestrator.plan.label', { goal: 'Finish notes' })
    })
    await expect(plan.getByRole('listitem')).toHaveCount(2)
    await expect(plan.getByRole('listitem').nth(0)).toHaveAccessibleName('Finish notes')
    await expect(plan.getByRole('listitem').nth(1)).toHaveAccessibleName('Add search')
    const { goals } = await page.evaluate(() => window.moly.getOrchestrator('project'))
    const { sessions } = await page.evaluate(() => window.moly.getState())
    const sessionTitle = sessions.find(({ id }) => id === sessionId)?.name
    expect(goals).toMatchObject([
      {
        text: 'Finish notes\n\nAdd search',
        source: { kind: 'session', sessionId, sessionTitle }
      }
    ])

    await expect(
      page
        .getByRole('region', { name: t('chat.transcript') })
        .getByText(
          t('orchestrator.line.fromSession', { session: sessionTitle ?? '', title: 'Finish notes' })
        )
    ).toBeVisible()
    await page.getByRole('button', { name: t('orchestrator.line.openSession') }).click()
    await expect(
      page
        .getByRole('region', { name: t('chat.transcript') })
        .getByText(/tool:give_to_orchestrator:.*"plan":"being planned"/)
    ).toBeVisible()
  } finally {
    await close(launched)
  }
})
