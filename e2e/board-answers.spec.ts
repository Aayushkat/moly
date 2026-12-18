import { expect, test, type Page } from '@playwright/test'
import { t } from '../src/renderer/src/strings/t'
import { close, launch, openSpace } from './launch'

async function startSession(page: Page): Promise<string> {
  return page.evaluate(async () => {
    const picked = await window.moly.pickRepo()
    if (!picked) throw new Error('Missing fixture repository')
    const state = await window.moly.getState()
    const spaceId = state.spaces[0].id
    const project = await window.moly.addProject({ repoPath: picked.repoPath, spaceId })
    await window.moly.updateSpace(spaceId, { permissionPolicy: 'ask' })
    const { session } = await window.moly.createTask({
      projectId: project.id,
      title: 'Board answers',
      agent: 'claude'
    })
    return session.id
  })
}

async function openBoard(page: Page): Promise<void> {
  await page
    .getByRole('group', { name: t('sidebar.boardAndSpaces') })
    .getByRole('button', { name: new RegExp(`^${t('sidebar.boardAll')}`) })
    .click()
}

test('a permission allowed on the Board runs, and a denial carries its reason to the agent', async () => {
  const launched = await launch()
  const { page } = launched
  try {
    const sessionId = await startSession(page)
    await openBoard(page)
    const needsYou = page.getByRole('region', { name: t('board.needsYou') })
    const card = needsYou.getByRole('article', { name: t('permission.label') })

    await page.evaluate((id) => window.moly.sendPrompt(id, 'PERMISSION npm test'), sessionId)
    await expect(card).toContainText(t('risk.safe.tests'))
    await expect(card).toContainText('npm test')
    await card.getByRole('button', { name: t('permission.allow'), exact: true }).click()
    await expect(card).toHaveCount(0)
    await expect(needsYou.getByRole('button', { name: t('needsYou.seeResult') })).toBeVisible()

    await page.evaluate((id) => window.moly.sendPrompt(id, 'PERMISSION git push'), sessionId)
    await expect(card).toContainText(t('risk.outside', { what: t('risk.reasons.publishes') }))
    await card.focus()
    await page.keyboard.press('n')
    const reason = card.getByRole('textbox', { name: t('needsYou.denyReason') })
    await expect(reason).toBeFocused()
    await reason.fill('Not on main')
    await reason.press('Enter')
    await expect(card).toHaveCount(0)

    await openSpace(page, 'Default')
    const transcript = page.getByRole('region', { name: t('chat.transcript') })
    await expect(transcript.getByText('allow', { exact: true })).toBeVisible()
    await expect(transcript.getByText('reject', { exact: true })).toBeVisible()
    await expect(transcript.getByText('echo: Not on main')).toBeVisible()
  } finally {
    await close(launched)
  }
})

test('a reply typed on the Board survives leaving the page and a reload, then reaches the session', async () => {
  const launched = await launch()
  const { page } = launched
  try {
    const sessionId = await startSession(page)
    await page.evaluate((id) => window.moly.sendPrompt(id, 'OPERATOR_WAIT'), sessionId)
    await openBoard(page)
    const needsYou = page.getByRole('region', { name: t('board.needsYou') })
    const card = needsYou.getByRole('article')
    await expect(card).toContainText('Waiting for your colour choice.')
    const reply = card.getByRole('textbox')
    await reply.fill('Use blue')

    const menu = page.getByRole('navigation', { name: t('sidebar.label') })
    await menu.getByRole('button', { name: new RegExp(`^${t('boardMenu.idle')}`) }).click()
    await menu.getByRole('button', { name: new RegExp(`^${t('boardMenu.now')}`) }).click()
    await expect(reply).toHaveValue('Use blue')
    await page.reload()
    await expect(reply).toHaveValue('Use blue')

    await reply.press('Enter')
    await expect(card).toHaveCount(0)
    await expect
      .poll(() => page.evaluate(() => localStorage.getItem('moly.board.replyDrafts')))
      .toBe('{}')
    await openSpace(page, 'Default')
    await expect(page.getByRole('region', { name: t('chat.transcript') })).toContainText(
      'echo: Use blue'
    )
  } finally {
    await close(launched)
  }
})
