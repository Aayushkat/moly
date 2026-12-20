import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test, type Locator, type Page } from '@playwright/test'
import { plural, t } from '../src/renderer/src/strings/t'
import { close, launch, openSpace, seedStartAccount, sidebarOf, TURN } from './launch'

async function createTask(page: Page): Promise<string> {
  const worktree = await page.evaluate(async () => {
    const picked = await window.moly.pickRepo()
    if (!picked) throw new Error('Missing fixture repository')
    const state = await window.moly.getState()
    const project = await window.moly.addProject({
      repoPath: picked.repoPath,
      spaceId: state.spaces[0].id
    })
    const { task } = await window.moly.createTask({
      projectId: project.id,
      title: 'Restore and fork',
      agent: 'claude'
    })
    return task.worktreePath
  })
  await openSpace(page, 'Default')
  return worktree
}

test('restores the files to before reply 2 of 3, undoes that, forks at reply 1, and forks at reply 2 with its files', async () => {
  test.setTimeout(180_000)
  const launched = await launch(seedStartAccount)
  const { page } = launched
  try {
    const worktree = await createTask(page)
    const composer = page.getByRole('textbox', { name: t('chat.composerLabel') })
    const transcript = page.getByRole('region', { name: t('chat.transcript') })
    const replyTo = (file: string): Locator =>
      transcript.locator('.group\\/message').filter({ hasText: `echo: WRITE ${file}` })
    const action = (reply: Locator, name: 'rewind.restore' | 'rewind.fork'): Locator =>
      reply.getByRole('button', { name: t(name), exact: true })
    const file = (name: string): boolean => existsSync(join(worktree, name))

    for (const name of ['one.txt', 'two.txt', 'three.txt']) {
      await composer.fill(`WRITE ${name}`)
      await composer.press('Enter')
      // A reply's restore point is sealed once its Restore files is on; the next prompt then gets its own.
      await expect(action(replyTo(name), 'rewind.restore')).toHaveAttribute(
        'aria-disabled',
        'false',
        TURN
      )
    }
    expect(['one.txt', 'two.txt', 'three.txt'].map(file)).toEqual([true, true, true])

    const second = replyTo('two.txt')
    await second.hover()
    await action(second, 'rewind.restore').click()
    const restore = page.getByRole('dialog', { name: t('rewind.restoreTitle') })
    await expect(restore.getByRole('listitem')).toHaveText([
      /two\.txt.*Removed/,
      /three\.txt.*Removed/
    ])
    await restore.getByRole('button', { name: plural('rewind.restoreCount', 2) }).click()
    await expect(restore).toBeHidden()
    expect(['one.txt', 'two.txt', 'three.txt'].map(file)).toEqual([true, false, false])
    await expect(second.getByRole('status')).toContainText(t('rewind.restored'))
    await expect(second).toContainText(t('rewind.undone'))
    await expect(replyTo('three.txt')).toContainText(t('rewind.undone'))

    await second.getByRole('button', { name: t('rewind.undo') }).click()
    await expect(second.getByRole('status')).toBeHidden()
    expect(['one.txt', 'two.txt', 'three.txt'].map(file)).toEqual([true, true, true])

    const first = replyTo('one.txt')
    await first.hover()
    await action(first, 'rewind.fork').click()
    const fork = page.getByRole('dialog', { name: t('rewind.forkTitle') })
    await expect(fork.getByRole('switch', { name: t('rewind.withFiles') })).toHaveAttribute(
      'aria-checked',
      'false'
    )
    await fork.getByRole('button', { name: t('rewind.forkCta'), exact: true }).click()
    await expect(fork).toBeHidden(TURN)
    await expect(replyTo('one.txt')).toBeVisible()
    await expect(replyTo('two.txt')).toHaveCount(0)
    await expect(transcript).toContainText(t('rewind.forkedFrom', { name: 'WRITE one.txt' }))
    expect(['one.txt', 'two.txt', 'three.txt'].map(file)).toEqual([true, true, true])

    await sidebarOf(page)
      .locator('.side-row', { hasText: 'WRITE one.txt', hasNotText: 'Fork of' })
      .getByRole('button', { name: t('board.openSession', { agent: 'Claude' }) })
      .click()
    const again = replyTo('two.txt')
    await again.hover()
    await action(again, 'rewind.fork').click()
    await fork.getByRole('switch', { name: t('rewind.withFiles') }).click()
    await fork.getByRole('button', { name: plural('rewind.forkRestoreCta', 2) }).click()
    await expect(fork).toBeHidden(TURN)
    await expect(replyTo('two.txt')).toBeVisible()
    await expect(replyTo('three.txt')).toHaveCount(0)
    await expect
      .poll(() => ['one.txt', 'two.txt', 'three.txt'].map(file))
      .toEqual([true, false, false])
    const chats = await page.evaluate(async () => {
      const state = await window.moly.getState()
      return state.sessions.length
    })
    expect(chats).toBe(3)
  } finally {
    await close(launched)
  }
})
