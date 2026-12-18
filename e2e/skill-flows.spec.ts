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
    await panel.getByRole('button', { name: t('skillFlows.new'), exact: true }).click()
    await page.getByLabel(t('skillFlows.name'), { exact: true }).fill('Build flow')
    await page.getByRole('button', { name: t('skillFlows.create'), exact: true }).click()
    await screen.getByRole('button', { name: t('skillFlows.add'), exact: true }).click()
    await page.getByRole('button', { name: /^alpha/ }).click()
    await expect(screen.getByRole('cell', { name: t('skillFlows.fixes') })).toBeVisible()
    await expect(
      screen.getByRole('button', { name: `${t('skillFlows.remove')}: alpha` })
    ).toBeVisible()
    const useFlow = screen.getByRole('button', {
      name: t('skillFlows.useForNewSessions'),
      exact: true
    })
    await useFlow.click()
    await expect(useFlow).toHaveAttribute('aria-pressed', 'true')
    await expect(screen.getByRole('status')).toContainText('2 changed')
    await panel.getByRole('button', { name: t('settings.back'), exact: true }).click()

    await sidebar.getByRole('button', { name: 'Default', exact: true }).click()
    await sidebar
      .getByRole('button', { name: t('sidebar.addTask', { project: 'notes-app' }), exact: true })
      .click()
    const dialog = page.getByRole('dialog', { name: t('newTask.title') })
    const picker = dialog.getByLabel(t('skillFlows.forSession'), { exact: true })
    await expect(picker).toHaveValue(/.+/)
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
