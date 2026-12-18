import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import { hashSkillFolder } from '../src/main/skills/content-hash'
import { writeLibraryIndex } from '../src/main/skills/library-index'
import { defaultState } from '../src/main/store'
import { t } from '../src/renderer/src/strings/t'
import { makeClaudeBase, makeCodexBase } from '../tests/fixtures/config-fixtures'
import { close, launch, seedStartAccount } from './launch'
import { fixtureBin, fixturePath } from './host'

test('a skill flow is used for new sessions, its skills go to every space, and a new session gets a copy', async () => {
  const launched = await launch(async (dir) => {
    const library = join(dir, 'moly', 'skills')
    await mkdir(join(library, 'alpha'), { recursive: true })
    await writeFile(
      join(library, 'alpha', 'SKILL.md'),
      '---\nname: alpha\ndescription: Alpha skill\n---\nAlpha body'
    )
    await writeLibraryIndex(library, {
      version: 1,
      skills: {
        alpha: {
          source: { kind: 'folder', path: '/source/alpha' },
          hash: await hashSkillFolder(join(library, 'alpha')),
          tags: [],
          addedAt: '2026-11-14'
        }
      }
    })
    const state = defaultState()
    state.spaces.push({ ...state.spaces[0], id: 'pet', name: 'Pet', slug: 'pet' })
    await seedStartAccount(dir, state)
    return {
      MOLY_HOME: join(dir, 'moly'),
      MOLY_CLAUDE_BASE: makeClaudeBase(dir),
      MOLY_CODEX_BASE: makeCodexBase(dir),
      MOLY_RESOLVING_SHELL_ENV: '1',
      PATH: fixturePath([fixtureBin()])
    }
  })
  const { page } = launched
  try {
    const sidebar = page.getByRole('navigation', { name: t('sidebar.label') })
    await page.evaluate(async () => {
      const picked = await window.moly.pickRepo()
      if (!picked) throw new Error('Missing fixture repository')
      const state = await window.moly.getState()
      await window.moly.addProject({ repoPath: picked.repoPath, spaceId: state.spaces[0].id })
    })
    await sidebar.getByRole('button', { name: 'Default', exact: true }).click()
    await expect(sidebar.getByText('notes-app')).toBeVisible()

    await page.getByRole('button', { name: 'Skills', exact: true }).click()
    const screen = page.getByRole('region', { name: 'Skills', exact: true })
    const panel = page.getByRole('navigation', { name: t('skills.sidebar'), exact: true })
    await panel.getByRole('button', { name: t('skillFlows.title'), exact: true }).click()
    await screen.getByRole('button', { name: t('skillFlows.groups.code.new'), exact: true }).click()
    const name = screen.getByLabel(t('skillFlows.card.name'), { exact: true })
    await name.fill('Build flow')
    await name.press('Enter')
    const card = screen.getByRole('article', { name: 'Build flow', exact: true })
    await card.getByRole('button', { name: t('skillFlows.card.addStep'), exact: true }).click()
    await page.getByRole('button', { name: /^alpha/ }).click()
    await expect(card).toContainText(t('skillFlows.card.fixes.code'))
    await expect(
      card.getByRole('button', { name: `${t('skillFlows.card.removeStep')}: alpha` })
    ).toBeVisible()
    const newSessions = screen.getByRole('button', {
      name: t('skillFlows.places.allNew'),
      exact: true
    })
    await newSessions.click()
    await screen.getByRole('menuitemradio', { name: 'Build flow', exact: true }).click()
    await expect(newSessions).toHaveText('Build flow')
    await expect(screen.getByRole('status')).toContainText('4 changed')
    await expect(screen.locator('[data-readiness="ready"]')).toHaveCount(2)
    await panel.getByRole('button', { name: t('settings.back'), exact: true }).click()

    await sidebar.getByRole('button', { name: 'Default', exact: true }).click()
    await sidebar
      .getByRole('button', { name: t('sidebar.addTask', { project: 'notes-app' }), exact: true })
      .click()
    const dialog = page.getByRole('dialog', { name: t('newTask.title') })
    const picker = dialog.getByRole('button', { name: t('skillFlows.forSession'), exact: true })
    await expect(picker).toContainText('Build flow')
    await expect(dialog).toContainText('alpha → fixes')
    await dialog.getByLabel(t('newTask.titleLabel')).fill('Flow session')
    await dialog.getByRole('button', { name: t('newTask.create') }).click()
    await expect
      .poll(() =>
        page.evaluate(() =>
          window.moly.getState().then((state) => state.sessions.map((session) => session.skillFlow))
        )
      )
      .toEqual([{ name: 'Build flow', skills: ['alpha'] }])
  } finally {
    await close(launched)
  }
})
