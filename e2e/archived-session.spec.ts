import { expect, test } from '@playwright/test'
import { t } from '../src/renderer/src/strings/t'
import { close, launch, openSpace, seedStartAccount, waitForAgentStart } from './launch'

test('opening an archived session reads it without restoring; the bar restores it', async () => {
  const launched = await launch((dir) => seedStartAccount(dir))
  const { page } = launched
  try {
    const sessionId = await page.evaluate(async () => {
      const picked = await window.moly.pickRepo()
      if (!picked) throw new Error('Missing fixture repository')
      const state = await window.moly.getState()
      const project = await window.moly.addProject({
        repoPath: picked.repoPath,
        spaceId: state.spaces[0].id
      })
      const { session } = await window.moly.createTask({
        projectId: project.id,
        title: 'Archived read',
        agent: 'claude'
      })
      return session.id
    })
    await waitForAgentStart(page, sessionId)
    await page.evaluate((id) => window.moly.archiveSession(id), sessionId)
    const sidebar = page.getByRole('navigation', { name: t('sidebar.label') })
    await openSpace(page, 'Default')
    await sidebar.getByRole('button', { name: /^Archived sessions/ }).click()
    await sidebar.getByRole('button', { name: t('board.openSession', { agent: 'Claude' }) }).click()
    const bar = page.getByRole('status').filter({ hasText: t('chat.archivedBar') })
    await expect(bar).toBeVisible()
    await expect(page.getByRole('textbox')).toHaveCount(0)
    const archivedAt = (): Promise<string | null | undefined> =>
      page.evaluate(
        async (id) => (await window.moly.getState()).sessions.find((s) => s.id === id)?.archivedAt,
        sessionId
      )
    expect(await archivedAt()).not.toBeNull()
    await bar.getByRole('button', { name: t('sidebar.restore') }).click()
    await expect(bar).toHaveCount(0)
    await expect(page.getByRole('textbox')).toBeVisible()
    expect(await archivedAt()).toBeNull()
  } finally {
    await close(launched)
  }
})
