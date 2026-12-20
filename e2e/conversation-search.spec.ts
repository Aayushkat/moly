import { expect, test } from '@playwright/test'
import { join } from 'node:path'
import { fixtureGitEnv, runGit } from '../tests/fixtures/git'
import { defaultState } from '../src/main/store'
import { t } from '../src/renderer/src/strings/t'
import { close, launch, openSpace, seedStartAccount, TURN, watchReplies } from './launch'

for (const archived of [false, true]) {
  test(`a palette match opens its ${archived ? 'archived' : 'live'} session at the reply and stays inside its space`, async () => {
    test.setTimeout(180_000)
    const launched = await launch(async (dir) => {
      const state = defaultState()
      state.spaces.push({
        ...state.spaces[0],
        id: 'other',
        name: 'Other',
        identity: { ...state.spaces[0].identity, claudeAccountIds: ['start-account'] }
      })
      await seedStartAccount(dir, state)
    })
    const { page } = launched
    try {
      const replied = await watchReplies(page)
      const otherRepo = join(launched.dir, 'other-repo')
      await runGit(fixtureGitEnv(launched.dir), launched.dir, 'clone', launched.repo, otherRepo)
      const sessions = await page.evaluate(async (otherRepo) => {
        const picked = await window.moly.pickRepo()
        if (!picked) throw new Error('Missing fixture repository')
        const state = await window.moly.getState()
        const sessions: string[] = []
        for (const [index, space] of state.spaces.entries()) {
          const project = await window.moly.addProject({
            repoPath: index === 0 ? picked.repoPath : otherRepo,
            spaceId: space.id
          })
          const { session } = await window.moly.createTask({
            projectId: project.id,
            title: index === 0 ? 'Local discussion' : 'Other discussion',
            agent: 'claude'
          })
          sessions.push(session.id)
          await window.moly.sendPrompt(session.id, 'echo amber lighthouse phrase')
        }
        return sessions
      }, otherRepo)
      for (const id of sessions) await replied(id)
      await expect
        .poll(
          () =>
            page.evaluate(async (ids) => {
              const state = await window.moly.getState()
              return ids.every(
                (id) => state.sessions.find((session) => session.id === id)?.status === 'idle'
              )
            }, sessions),
          TURN
        )
        .toBe(true)
      await expect
        .poll(
          () =>
            page.evaluate(async () => {
              const state = await window.moly.getState()
              return Promise.all(
                state.spaces.map(
                  async (space) =>
                    (await window.moly.searchConversations(space.id, 'amber lighthouse phrase'))
                      .length > 0
                )
              )
            }),
          TURN
        )
        .toEqual([true, true])
      if (archived) await page.evaluate((id) => window.moly.archiveSession(id), sessions[0])
      await openSpace(page, 'Default')
      await page
        .getByRole('navigation', { name: t('sidebar.label') })
        .getByRole('button', { name: t('sidebar.boardAll'), exact: true })
        .click()
      await page.keyboard.press('ControlOrMeta+k')
      const palette = page.getByRole('dialog', { name: t('palette.title') })
      const search = palette.getByRole('textbox', { name: t('palette.search') })
      await search.fill('amber lighthouse phrase')
      await expect(palette.getByText(t('palette.conversations'), { exact: true })).toBeVisible(TURN)
      // Chats of every space are listed by title; only the matches inside replies stay in the space.
      const found = palette
        .locator('li')
        .filter({ has: page.locator('strong') })
        .filter({ hasText: 'echo:' })
      await expect(found.filter({ hasText: 'Local discussion' })).not.toHaveCount(0)
      await expect(found.filter({ hasText: 'Other discussion' })).toHaveCount(0)
      await found.first().getByRole('button').click()
      const marked = page.locator('[data-found]')
      await expect(marked).toContainText('echo: echo amber lighthouse phrase')
      await expect(marked).toBeInViewport()
      await expect(page.getByRole('status').filter({ hasText: t('chat.archivedBar') })).toHaveCount(
        archived ? 1 : 0
      )
      await expect(page.getByRole('textbox', { name: t('chat.composerLabel') })).toHaveCount(
        archived ? 0 : 1
      )
    } finally {
      await close(launched)
    }
  })
}
