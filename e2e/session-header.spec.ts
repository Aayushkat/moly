import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, test, type Locator, type Page } from '@playwright/test'
import { defaultState } from '../src/main/store'
import { t } from '../src/renderer/src/strings/t'
import {
  addProjectOnFirstRun,
  close,
  launch,
  openSpace,
  seedStartAccount,
  waitForAgentStart
} from './launch'
import { fixtureBin, fixturePath } from './host'

function headerLayout(page: Page): Promise<{ text: string; fits: boolean }> {
  return page.evaluate(() => {
    const header = document.querySelector('.title-content')
    if (!header) throw new Error('Missing session header')
    return { text: header.textContent ?? '', fits: header.scrollWidth <= header.clientWidth }
  })
}

function textPoint(input: Locator, offset: number): Promise<{ x: number; y: number }> {
  return input.evaluate((element: HTMLInputElement, offset) => {
    const style = getComputedStyle(element)
    const context = document.createElement('canvas').getContext('2d')
    if (!context) throw new Error('Missing text measurement context')
    context.font = style.font
    return {
      x: parseFloat(style.paddingLeft) + context.measureText(element.value.slice(0, offset)).width,
      y: element.clientHeight / 2
    }
  }, offset)
}

test('header rename supports caret clicks and partial mouse selection while preserving drag regions', async () => {
  const launched = await launch((dir) => seedStartAccount(dir))
  const { page } = launched
  try {
    const name = 'mmmmmmmm'
    const sessionId = await page.evaluate(async (name) => {
      const picked = await window.moly.pickRepo()
      if (!picked) throw new Error('Missing fixture repository')
      const state = await window.moly.getState()
      const project = await window.moly.addProject({
        repoPath: picked.repoPath,
        spaceId: state.spaces[0].id
      })
      const { session } = await window.moly.createTask({
        projectId: project.id,
        title: 'Header rename',
        agent: 'claude'
      })
      await window.moly.renameSession(session.id, name)
      return session.id
    }, name)
    await openSpace(page, 'Default')
    await waitForAgentStart(page, sessionId)
    const header = page.locator('.title-bar')
    await header.getByRole('button', { name, exact: true }).click()
    const input = header.getByRole('textbox', { name: t('session.nameField') })
    await expect(input).toBeFocused()
    await expect(input).toHaveJSProperty('selectionStart', 0)
    await expect(input).toHaveJSProperty('selectionEnd', name.length)

    await input.click({ position: await textPoint(input, 4) })
    await expect(input).toHaveJSProperty('selectionStart', 4)
    await expect(input).toHaveJSProperty('selectionEnd', 4)
    await page.keyboard.type('X')
    await expect(input).toHaveValue('mmmmXmmmm')

    const start = await textPoint(input, 2)
    const end = await textPoint(input, 6)
    const bounds = await input.boundingBox()
    if (!bounds) throw new Error('Missing header rename bounds')
    await page.mouse.move(bounds.x + start.x, bounds.y + start.y)
    await page.mouse.down()
    await page.mouse.move(bounds.x + end.x, bounds.y + end.y, { steps: 8 })
    await page.mouse.up()
    await expect(input).toHaveJSProperty('selectionStart', 2)
    await expect(input).toHaveJSProperty('selectionEnd', 6)
    await expect(input).toHaveCSS('-webkit-app-region', 'no-drag')
    await expect(header).toHaveCSS('-webkit-app-region', 'drag')

    await input.press('Escape')
    await expect(header.getByRole('button', { name, exact: true })).toBeVisible()
  } finally {
    await close(launched)
  }
})

test('the one-line header fits narrow and wide widths and copies worktree details from the sidebar', async () => {
  const launched = await launch(async (dir) => {
    const ghConfigDir = join(dir, 'gh', 'test-login')
    await mkdir(ghConfigDir, { recursive: true })
    await writeFile(join(ghConfigDir, '.stub-token'), 'fake-token\n')
    const state = defaultState()
    state.githubAccounts.push({
      id: 'github',
      login: 'test-login',
      ghConfigDir,
      createdAt: '2026-01-01T00:00:00.000Z'
    })
    Object.assign(state.spaces[0].identity, {
      githubAccountId: 'github',
      commitName: 'Header Test',
      commitEmail: 'header-test-with-a-long-address@users.noreply.github.com'
    })
    await seedStartAccount(dir, state)
    return {
      MOLY_RESOLVING_SHELL_ENV: '1',
      PATH: fixturePath([fixtureBin()])
    }
  })
  const { page } = launched
  try {
    const sidebar = page.getByRole('navigation', { name: t('sidebar.label') })
    await addProjectOnFirstRun(page)
    await page.getByRole('button', { name: t('project.openFolder'), exact: true }).click()
    await expect(sidebar.getByText('notes-app')).toBeVisible()
    await page
      .getByRole('main')
      .getByRole('button', { name: t('board.newTask'), exact: true })
      .click()
    const dialog = page.getByRole('dialog', { name: t('newTask.title') })
    await dialog.getByLabel(t('newTask.titleLabel')).fill('Header fit')
    await dialog.getByRole('radio', { name: t('vendor.claude') }).check()
    await dialog.getByRole('button', { name: t('newTask.create') }).click()
    await expect(
      page.locator('.title-content').getByText('Header fit', { exact: true })
    ).toBeVisible()
    for (const width of [960, 1280, 1600]) {
      await page.setViewportSize({ width, height: 720 })
      await expect.poll(async () => (await headerLayout(page)).fits).toBe(true)
      const { text } = await headerLayout(page)
      expect(text).not.toContain('Big')
      expect(text).not.toContain('Low')
      expect(text).not.toContain('moly/header-fit')
      expect(text).not.toContain('test-login')
      await expect(page.getByRole('button', { name: 'Session actions' })).toHaveCount(0)
      const preview = page.getByRole('button', { name: t('preview.title'), exact: true })
      await expect(preview).toHaveText('')
      await expect(preview).toHaveAttribute('title', t('preview.title'))
      await expect(preview).toHaveAttribute('aria-pressed', 'false')
      await expect(
        page.locator('.title-bar').getByRole('button', { name: t('preview.title') })
      ).toHaveCount(1)
      const title = page.locator('.title-content').getByText('Header fit', { exact: true })
      await expect(title).toHaveJSProperty('tagName', 'SPAN')
    }
    await sidebar
      .getByRole('button', { name: 'Header fit', exact: true })
      .click({ button: 'right' })
    const menu = sidebar.getByRole('menu')
    await expect(menu.getByRole('menuitem', { name: t('delete.taskMenu') })).toBeVisible()
    const task = await page.evaluate(async () => (await window.moly.getState()).tasks[0])
    for (const [label, value] of [
      [t('sidebar.copyBranch'), task.branch],
      [t('sidebar.copyFolderPath'), task.worktreePath]
    ]) {
      const item = menu.getByRole('menuitem', { name: label })
      await item.click()
      await expect(item.getByRole('status')).toHaveText(t('header.copied'))
      expect(await launched.app.evaluate(({ clipboard }) => clipboard.readText())).toBe(value)
      await expect(item.getByRole('status')).toHaveCount(0)
    }
    await page.keyboard.press('Escape')
  } finally {
    await close(launched)
  }
})
