import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import { t } from '../src/renderer/src/strings/t'
import { addProjectOnFirstRun, close, launch, seedStartAccount, TURN } from './launch'

const VALUE = 'fixture-secret-value'
const LAUNCH_VALUE = 'fixture-project-secret-value'
const CHANGED = 'fixture-changed-secret-value'

test('a project secret is added in Project settings, a reserved name is refused and Test reports a missing value', async () => {
  const launched = await launch((dir) => seedStartAccount(dir))
  const { page, dir } = launched
  const secretsFile = join(dir, 'user-data', 'test-secrets.json')
  try {
    await addProjectOnFirstRun(page)
    await page.getByRole('button', { name: t('project.openFolder'), exact: true }).click()
    const sidebar = page.getByRole('navigation', { name: t('sidebar.label') })
    await expect(sidebar.getByText('notes-app', { exact: true })).toBeVisible()
    await sidebar
      .getByRole('button', { name: t('space.menu', { name: 'notes-app' }), exact: true })
      .click()
    await sidebar.getByRole('menuitem', { name: t('settings.title'), exact: true }).click()
    const settings = page.getByRole('region', {
      name: t('settings.scopeTitle', { name: 'notes-app' }),
      exact: true
    })
    const secrets = settings.locator('section', { hasText: t('projectSecrets.lead') })
    await expect(secrets.getByText(t('projectSecrets.empty'), { exact: true })).toBeVisible()
    await expect(
      secrets.getByRole('button', { name: t('projectSecrets.test'), exact: true })
    ).toBeDisabled()

    const add = secrets.getByRole('button', { name: t('projectSecrets.add'), exact: true })
    const save = secrets.getByRole('button', { name: t('projectSecrets.save'), exact: true })
    await add.click()
    await secrets.getByLabel(t('projectSecrets.name'), { exact: true }).fill('PATH')
    await secrets.getByLabel(t('projectSecrets.value'), { exact: true }).fill(VALUE)
    await save.click()
    await expect(secrets.getByRole('alert')).toHaveText(
      t('projectSecrets.reservedName', { name: 'PATH' })
    )

    await secrets.getByLabel(t('projectSecrets.name'), { exact: true }).fill('FOO_KEY')
    await save.click()
    await expect(secrets.getByLabel(t('projectSecrets.value'), { exact: true })).toHaveCount(0)
    const row = secrets.getByRole('group', { name: 'FOO_KEY', exact: true })
    await expect(row).toContainText(t('mcp.inKeychain'))
    expect(await readFile(secretsFile, 'utf8')).toContain(VALUE)

    await writeFile(secretsFile, '{}')
    await secrets.getByRole('button', { name: t('projectSecrets.test'), exact: true }).click()
    await expect(row).toContainText(t('mcp.secretMissing'))
    await expect(
      row.getByRole('button', {
        name: t('projectSecrets.setValueFor', { name: 'FOO_KEY' }),
        exact: true
      })
    ).toBeVisible()
    await expect(page.getByText(VALUE)).toHaveCount(0)
  } finally {
    await close(launched)
  }
})

test('a new session gets the project secrets as env, names the missing one and is marked stale on a change', async () => {
  const launched = await launch((dir) => seedStartAccount(dir))
  const { page, dir } = launched
  try {
    await addProjectOnFirstRun(page)
    await page.getByRole('button', { name: t('project.openFolder'), exact: true }).click()
    const sidebar = page.getByRole('navigation', { name: t('sidebar.label') })
    await expect(sidebar.getByText('notes-app', { exact: true })).toBeVisible()
    const projectId = await page.evaluate(async (value) => {
      const project = (await window.moly.getState()).projects[0]
      await window.moly.saveProjectSecret(project.id, 'FOO', value)
      await window.moly.saveProjectSecret(project.id, 'GONE', value)
      return project.id
    }, LAUNCH_VALUE)
    // The value of GONE leaves the store behind Moly's back, as a keychain item deleted by hand.
    const store = join(dir, 'user-data', 'test-secrets.json')
    const items = JSON.parse(await readFile(store, 'utf8')) as Record<string, string>
    delete items[JSON.stringify([`molylab:project-secret:${projectId}`, 'GONE'])]
    await writeFile(store, JSON.stringify(items))

    await sidebar
      .getByRole('button', { name: t('sidebar.addTask', { project: 'notes-app' }), exact: true })
      .click()
    const dialog = page.getByRole('dialog', { name: t('newTask.title') })
    await dialog.getByLabel(t('newTask.titleLabel')).fill('Secrets')
    await dialog.getByRole('button', { name: t('newTask.create'), exact: true }).click()
    const transcript = page.getByRole('region', { name: t('chat.transcript') })
    const composer = page.getByRole('textbox', { name: t('chat.composerLabel') })
    await composer.fill('ENVSET FOO')
    await composer.press('Enter')
    await expect(transcript.getByText('envset:FOO=set', { exact: true })).toBeVisible(TURN)
    await expect(
      transcript.getByText(
        t('chat.secretMissing', { name: 'GONE', reason: t('chat.secretNoValue') }),
        { exact: true }
      )
    ).toBeVisible()

    const sessionId = await page.evaluate(async () => (await window.moly.getState()).sessions[0].id)
    const identity = (): ReturnType<typeof window.moly.getSessionIdentity> =>
      page.evaluate((id) => window.moly.getSessionIdentity(id), sessionId)
    expect(await identity()).toMatchObject({ stale: false })
    await page.evaluate(
      ([id, value]) => window.moly.saveProjectSecret(id, 'FOO', value),
      [projectId, CHANGED]
    )
    await expect.poll(identity).toMatchObject({ stale: true })

    const state = await readFile(join(dir, 'user-data', 'state.json'), 'utf8')
    expect(state).toContain('"FOO"')
    expect(state).not.toContain(LAUNCH_VALUE)
    expect(state).not.toContain(CHANGED)
  } finally {
    await close(launched)
  }
})
