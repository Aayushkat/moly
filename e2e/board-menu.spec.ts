import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import { defaultState } from '../src/main/store'
import { addProject, createSpace } from '../src/main/spaces'
import { t } from '../src/renderer/src/strings/t'
import type { Session } from '../src/shared/types'
import { fixtureGitEnv, runGit } from '../tests/fixtures/git'
import { sessionOf, taskOf } from '../tests/fixtures/session'
import { close, launch } from './launch'
import { fixtureBin, fixturePath } from './host'

const STUB_PATH = fixturePath([fixtureBin()])

async function seedTwoSpaces(dir: string): Promise<NodeJS.ProcessEnv> {
  const clientRepo = join(dir, 'client-app')
  const env = fixtureGitEnv(dir)
  await runGit(env, dir, 'init', '-b', 'main', clientRepo)
  const state = defaultState()
  state.spaces[0].name = 'Home'
  const client = createSpace(state, 'Client X')
  const home = addProject(state, join(dir, 'notes-app'), state.spaces[0].id)
  const clientProject = addProject(state, clientRepo, client.id)
  const worktree = (
    id: string,
    projectId: string,
    title: string,
    status: Session['status']
  ): void => {
    state.tasks.push(taskOf(id, { projectId, title, worktreePath: join(dir, 'worktrees', id) }))
    state.sessions.push(
      sessionOf(id, { taskId: id, status, lastActiveAt: '2026-01-01T00:00:00.000Z' })
    )
  }
  worktree('home-stopped', home.id, 'Home fix', 'error')
  worktree('client-stopped', clientProject.id, 'Client fix', 'error')
  worktree('home-done', home.id, 'Home notes', 'idle')
  worktree('client-done', clientProject.id, 'Client export', 'idle')
  await mkdir(join(dir, 'user-data'), { recursive: true })
  await writeFile(join(dir, 'user-data', 'state.json'), JSON.stringify(state))
  return { PATH: STUB_PATH, MOLY_RESOLVING_SHELL_ENV: '1' }
}

function sidebar(page: Page): ReturnType<Page['getByRole']> {
  return page.getByRole('navigation', { name: t('sidebar.label') })
}

function subtitle(page: Page): ReturnType<Page['locator']> {
  return page.locator('.title-bar h1 + span')
}

test('the Board menu opens each page, filters by space and starts an account sign-in', async () => {
  const launched = await launch(seedTwoSpaces)
  const { app, page } = launched
  try {
    const menu = sidebar(page)
    const filter = menu.getByRole('group', { name: t('boardMenu.filter') })
    const needsYou = page.getByRole('region', { name: t('board.needsYou') })

    await expect(subtitle(page)).toHaveText(`·${t('boardMenu.now')}`)
    await expect(needsYou).toContainText('Home fix')
    await expect(needsYou).toContainText('Client fix')
    await expect(menu.getByRole('button', { name: /^Now/ }).locator('.badge')).toHaveText('2')

    const clientRow = filter.getByRole('button', {
      name: t('boardMenu.onlySpace', { space: 'Client X' })
    })
    await expect(clientRow.locator('.badge')).toHaveText('1')
    await clientRow.click()
    await expect(subtitle(page)).toHaveText(`·${t('boardMenu.now')}·Client X`)
    await expect(needsYou).toContainText('Client fix')
    await expect(needsYou).not.toContainText('Home fix')
    await expect(menu.getByRole('button', { name: /^Now/ }).locator('.badge')).toHaveText('2')
    await expect(clientRow).toHaveAttribute('aria-current', 'true')

    await menu.getByRole('button', { name: /^Idle/ }).click()
    await expect(subtitle(page)).toHaveText(`·${t('boardMenu.idle')}·Client X`)
    const finished = page.getByRole('region', { name: t('idle.finished') })
    await expect(finished).toContainText('Client export')
    await expect(finished).not.toContainText('Home notes')
    await filter.getByRole('button', { name: t('boardMenu.allSpaces') }).click()
    await expect(subtitle(page)).toHaveText(`·${t('boardMenu.idle')}`)
    await expect(finished).toContainText('Home notes')
    await expect(finished).toContainText('Client export')

    await app.evaluate(({ ipcMain }) => {
      const calls: unknown[][] = []
      Object.assign(globalThis, { signInCalls: calls })
      ipcMain.removeHandler('moly:startAccountLogin')
      ipcMain.handle('moly:startAccountLogin', (_event, ...args: unknown[]) => {
        calls.push(['start', ...args])
        return { loginId: 'board-login' }
      })
      ipcMain.removeHandler('moly:cancelAccountLogin')
      ipcMain.handle('moly:cancelAccountLogin', (_event, ...args: unknown[]) => {
        calls.push(['cancel', ...args])
      })
    })
    await menu.getByRole('button', { name: t('boardMenu.accounts'), exact: true }).click()
    await expect(subtitle(page)).toHaveText(`·${t('boardMenu.accounts')}`)
    await expect(page.getByText(t('accountsPage.lead'))).toBeVisible()
    await expect(filter.locator('[aria-current]')).toHaveCount(0)
    await page.getByRole('button', { name: t('accounts.add') }).click()
    await page.getByRole('menuitem', { name: t('accountsPage.vendor.claude') }).click()
    await expect(page.getByText(t('accounts.starting'))).toBeVisible()
    await app.evaluate(({ BrowserWindow }) => {
      BrowserWindow.getAllWindows()[0].webContents.send('moly:event', {
        type: 'login-status',
        loginId: 'board-login',
        status: 'waiting'
      })
    })
    await page.getByRole('button', { name: t('common.cancel') }).click()
    await expect
      .poll(() => app.evaluate(() => Reflect.get(globalThis, 'signInCalls')))
      .toEqual([
        ['start', 'claude', {}],
        ['cancel', 'board-login']
      ])

    await menu.getByRole('button', { name: /^Now/ }).click()
    await expect(subtitle(page)).toHaveText(`·${t('boardMenu.now')}`)
    await expect(needsYou).toContainText('Home fix')
  } finally {
    await close(launched)
  }
})

test('first run offers one button, Add a project folder', async () => {
  const launched = await launch()
  const { page } = launched
  try {
    const main = page.getByRole('main')
    await expect(main).toContainText(t('board.firstRunBody'))
    await main.getByRole('button', { name: t('board.addProjectFolder') }).click()
    await expect(page.getByRole('dialog')).toBeVisible()
  } finally {
    await close(launched)
  }
})
