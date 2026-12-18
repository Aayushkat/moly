import { expect, test } from '@playwright/test'
import { t } from '../src/renderer/src/strings/t'
import { close, launch } from './launch'

test('repeated waits stay in Needs you until an answer resumes the same session', async () => {
  const launched = await launch()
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
        title: 'Operator decision',
        agent: 'claude'
      })
      await window.moly.sendPrompt(session.id, 'OPERATOR_WAIT')
      return session.id
    })
    const sidebar = page.getByRole('navigation', { name: t('sidebar.label') })
    await sidebar
      .getByRole('button', {
        name: t('sidebar.placeNeedsYou', { name: t('sidebar.boardAll') }),
        exact: true
      })
      .click()
    const strip = page.getByRole('region', { name: t('board.needsYou') })
    await expect(strip).toContainText('Waiting for your colour choice.')
    await expect
      .poll(() =>
        page.evaluate(async (id) => {
          const session = (await window.moly.getState()).sessions.find((item) => item.id === id)
          return { count: session?.operatorWait?.count, blocked: session?.continuationBlocked }
        }, sessionId)
      )
      .toEqual({ count: 3, blocked: true })
    await strip.getByRole('button', { name: t('needsYou.openChat') }).click()
    const composer = page.getByRole('textbox', { name: t('chat.composerLabel') })
    await composer.fill('Use blue')
    await composer.press('Enter')
    await expect(page.getByRole('region', { name: t('chat.transcript') })).toContainText(
      'echo: Use blue'
    )
    await expect
      .poll(() =>
        page.evaluate(async (id) => {
          const session = (await window.moly.getState()).sessions.find((item) => item.id === id)
          return session?.operatorWait?.reason ?? null
        }, sessionId)
      )
      .toBeNull()
    await sidebar.getByRole('button', { name: t('sidebar.boardAll'), exact: true }).click()
    await expect(strip.getByRole('article')).toHaveCount(0)
  } finally {
    await close(launched)
  }
})
