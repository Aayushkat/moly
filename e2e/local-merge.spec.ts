import { existsSync } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import { plural, t } from '../src/renderer/src/strings/t'
import { fixtureGitEnv, runGit } from '../tests/fixtures/git'
import { addProjectOnFirstRun, close, launch, seedStartAccount, TURN } from './launch'

test('a finished session in a project without a remote merges into the local folder on its own, undoes it, and leaves an unsaved folder as it was', async () => {
  const launched = await launch(seedStartAccount)
  const { page, repo, dir } = launched
  const env = fixtureGitEnv(dir)
  const log = (): Promise<string> => runGit(env, repo, 'log', 'main', '--format=%s')
  const status = (): Promise<string> => runGit(env, repo, 'status', '--porcelain')
  const checkedOut = (): Promise<string> => runGit(env, repo, 'branch', '--show-current')
  try {
    expect(await runGit(env, repo, 'remote')).toBe('')
    const sidebar = page.getByRole('navigation', { name: t('sidebar.label') })
    await addProjectOnFirstRun(page)
    await page.getByRole('button', { name: t('project.openFolder'), exact: true }).click()
    await expect(sidebar.getByText('notes-app')).toBeVisible()
    await page
      .getByRole('main')
      .getByRole('button', { name: t('board.newTask'), exact: true })
      .click()
    const dialog = page.getByRole('dialog', { name: t('newTask.title') })
    await dialog.getByLabel(t('newTask.titleLabel')).fill('Add notes')
    await dialog.getByRole('radio', { name: t('vendor.claude') }).check()
    await dialog.getByRole('button', { name: t('newTask.create') }).click()

    const composer = page.getByRole('textbox', { name: t('chat.composerLabel') })
    await composer.fill('COMMIT notes.txt')
    await composer.press('Enter')
    const transcript = page.getByRole('region', { name: t('chat.transcript') })
    await expect(transcript.getByText('committed: notes.txt')).toBeVisible(TURN)

    const bar = page.getByRole('region', { name: t('localMerge.bar.label') })
    await expect(bar.getByText(t('localMerge.bar.merged'))).toBeVisible(TURN)
    expect(await log()).toContain('Add notes.txt')
    expect(existsSync(join(repo, 'notes.txt'))).toBe(true)
    expect(await status()).toBe('')
    expect(await checkedOut()).toBe('main')

    await bar.getByRole('button', { name: t('localMerge.bar.undo') }).click()
    await expect(bar.getByText(plural('localMerge.bar.ahead', 1))).toBeVisible(TURN)
    expect(await log()).toBe('Initial fixture')
    expect(existsSync(join(repo, 'notes.txt'))).toBe(false)
    expect(await status()).toBe('')
    expect(await checkedOut()).toBe('main')

    await writeFile(join(repo, 'README.md'), 'edited by hand\n')
    await bar.getByRole('button', { name: t('localMerge.bar.merge') }).click()
    await expect(bar.getByText(plural('localMerge.bar.waits.unsaved', 1))).toBeVisible(TURN)
    await bar.getByRole('button', { name: t('localMerge.bar.showFiles') }).click()
    await expect(bar.getByRole('list', { name: t('localMerge.bar.files') })).toHaveText('README.md')
    await expect(bar.getByRole('button', { name: t('localMerge.bar.tryAgain') })).toBeVisible()
    expect(await log()).toBe('Initial fixture')
    expect(await readFile(join(repo, 'README.md'), 'utf8')).toBe('edited by hand\n')
    expect(await status()).toBe('M README.md')
    expect(await checkedOut()).toBe('main')
  } finally {
    await close(launched)
  }
})
