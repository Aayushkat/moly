import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import { t } from '../src/renderer/src/strings/t'
import { addProjectOnFirstRun, close, launch, seedStartAccount } from './launch'

const MCP_REPLY = /^mcp:/

async function startSession(page: Page, title: string): Promise<string> {
  const sidebar = page.getByRole('navigation', { name: t('sidebar.label') })
  await sidebar.getByRole('button', { name: 'Default', exact: true }).click()
  await sidebar
    .getByRole('button', { name: t('sidebar.addTask', { project: 'notes-app' }), exact: true })
    .click()
  const dialog = page.getByRole('dialog', { name: t('newTask.title') })
  await dialog.getByLabel(t('newTask.titleLabel')).fill(title)
  await dialog.getByRole('button', { name: t('newTask.create'), exact: true }).click()
  const transcript = page.getByRole('region', { name: t('chat.transcript') })
  await expect(transcript.getByText(MCP_REPLY)).toHaveCount(0)
  const composer = page.getByRole('textbox', { name: t('chat.composerLabel') })
  await composer.fill('MCP')
  await composer.press('Enter')
  const reply = transcript.getByText(MCP_REPLY).last()
  await expect(reply).toBeVisible()
  return (await reply.textContent()) ?? ''
}

test('an MCP server set up in Settings reaches agents where it is switched on and leaves Keychain when removed', async () => {
  const launched = await launch((dir) => seedStartAccount(dir))
  const { page, dir } = launched
  const secrets = async (): Promise<string[]> =>
    Object.keys(
      JSON.parse(await readFile(join(dir, 'user-data', 'test-secrets.json'), 'utf8')) as object
    )
  const state = (): ReturnType<typeof window.moly.getState> =>
    page.evaluate(() => window.moly.getState())
  try {
    await addProjectOnFirstRun(page)
    await page.getByRole('button', { name: t('project.openFolder'), exact: true }).click()
    const sidebar = page.getByRole('navigation', { name: t('sidebar.label') })
    await expect(sidebar.getByText('notes-app', { exact: true })).toBeVisible()

    const settingsNav = page.getByRole('navigation', { name: t('settings.sidebar') })
    const openMcpServers = async (): Promise<void> => {
      await sidebar.getByRole('button', { name: t('settings.title'), exact: true }).click()
      await settingsNav.getByRole('button', { name: t('mcp.title'), exact: true }).click()
    }
    await openMcpServers()
    const settings = page.getByRole('region', { name: t('mcp.title'), exact: true })
    await settings.getByRole('button', { name: t('mcp.add'), exact: true }).click()
    await settings.getByLabel(t('mcp.name'), { exact: true }).fill('docs')
    await settings.getByLabel(t('mcp.url'), { exact: true }).fill('https://docs.example.test/mcp')
    await settings.getByLabel(t('mcp.headerName'), { exact: true }).fill('Authorization')
    await settings.getByLabel(t('mcp.header'), { exact: true }).fill('fixture-docs-value')
    await settings.getByRole('button', { name: t('mcp.save'), exact: true }).click()
    await expect
      .poll(async () => (await state()).mcpServers.map(({ name }) => name))
      .toEqual(['docs'])
    const serverId = (await state()).mcpServers[0]?.id ?? ''
    const ownItems = async (): Promise<string[]> =>
      (await secrets()).filter((key) => key.includes(`molylab:mcp-server:${serverId}`))
    await expect.poll(ownItems).toHaveLength(1)

    const docsRow = settings.locator('button[aria-expanded]', { hasText: 'docs' })
    await docsRow.click()
    await expect(docsRow).toHaveAttribute('aria-expanded', 'true')
    await expect(settings.getByText(t('mcp.inKeychain'), { exact: true })).toBeVisible()
    await settings
      .getByRole('button', { name: t('mcp.edit', { name: 'docs' }), exact: true })
      .click()
    await settings
      .getByLabel(t('mcp.url'), { exact: true })
      .fill('https://docs.example.test/v2/mcp')
    await settings.getByRole('button', { name: t('mcp.save'), exact: true }).click()
    await expect(docsRow).toContainText('https://docs.example.test/v2/mcp')
    await expect.poll(ownItems).toHaveLength(1)

    await settingsNav.getByRole('button', { name: 'Default', exact: true }).click()
    const toggle = page
      .getByRole('region', { name: t('settings.scopeTitle', { name: 'Default' }), exact: true })
      .getByRole('switch', { name: 'docs', exact: true })
    await expect(toggle).toHaveAttribute('aria-checked', 'false')
    await toggle.click()
    await expect(toggle).toHaveAttribute('aria-checked', 'true')
    await expect.poll(async () => (await state()).spaces[0]?.mcpServerIds).toEqual([serverId])
    await page.getByRole('button', { name: t('settings.close'), exact: true }).click()
    expect((await startSession(page, 'With docs')).split(/[:,]/)).toContain('docs')

    await sidebar
      .getByRole('button', { name: t('space.menu', { name: 'notes-app' }), exact: true })
      .click()
    await sidebar.getByRole('menuitem', { name: t('settings.title'), exact: true }).click()
    const projectSettings = page.getByRole('region', {
      name: t('settings.scopeTitle', { name: 'notes-app' }),
      exact: true
    })
    const projectToggle = projectSettings.getByRole('switch', { name: 'docs', exact: true })
    await expect(projectToggle).toHaveAttribute('aria-checked', 'true')
    await projectToggle.click()
    await expect(projectToggle).toHaveAttribute('aria-checked', 'false')
    await expect(projectSettings.getByText(t('mcp.projectChoice'), { exact: true })).toBeVisible()
    await page.getByRole('button', { name: t('settings.close'), exact: true }).click()
    expect((await startSession(page, 'Without docs')).split(/[:,]/)).not.toContain('docs')

    await openMcpServers()
    await docsRow.click()
    await settings
      .getByRole('button', { name: t('mcp.remove', { name: 'docs' }), exact: true })
      .click()
    await expect.poll(async () => (await state()).mcpServers).toEqual([])
    const after = await state()
    expect(after.spaces[0]?.mcpServerIds).toEqual([])
    expect(after.projects[0]?.overrides.mcpOverlay).toBeUndefined()
    await expect.poll(ownItems).toEqual([])
  } finally {
    await close(launched)
  }
})
