import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import { createSpace } from '../src/main/spaces'
import { defaultState } from '../src/main/store'
import { plural, t } from '../src/renderer/src/strings/t'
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

test('servers found in Claude Code and Codex files import into the current space with values only in Keychain, and one still missing its token opens for it', async () => {
  const claudeJson = JSON.stringify({
    mcpServers: {
      playwright: { command: 'npx', args: ['-y', '@playwright/mcp@latest'] },
      docs: {
        type: 'http',
        url: 'https://docs.example.test/mcp',
        headers: { 'X-Api-Key': 'fixture-import-value' }
      },
      events: { type: 'sse', url: 'https://events.example.test/sse' }
    }
  })
  const codexToml = `[mcp_servers.github]
url = "https://api.example.test/mcp/"
bearer_token_env_var = "GITHUB_PAT"
`
  const launched = await launch(async (dir) => {
    const home = join(dir, 'home')
    await mkdir(join(home, '.codex'), { recursive: true })
    await writeFile(join(home, '.claude.json'), claudeJson)
    await writeFile(join(home, '.codex', 'config.toml'), codexToml)
    const state = defaultState()
    createSpace(state, 'Work')
    state.mcpServers.push({
      id: 'playwright-server',
      name: 'playwright',
      transport: 'stdio',
      command: 'npx',
      args: ['-y', '@playwright/mcp@latest']
    })
    await seedStartAccount(dir, state)
    return { MOLY_REAL_HOME: home, MOLY_CODEX_BASE: join(home, '.codex') }
  })
  const { page, dir } = launched
  const state = (): ReturnType<typeof window.moly.getState> =>
    page.evaluate(() => window.moly.getState())
  try {
    const sidebar = page.getByRole('navigation', { name: t('sidebar.label') })
    await sidebar.getByRole('button', { name: 'Work', exact: true }).click()
    await sidebar.getByRole('button', { name: t('settings.title'), exact: true }).click()
    await page
      .getByRole('navigation', { name: t('settings.sidebar') })
      .getByRole('button', { name: t('mcp.title'), exact: true })
      .click()
    const settings = page.getByRole('region', { name: t('mcp.title'), exact: true })
    await settings.getByRole('button', { name: t('mcp.import.open'), exact: true }).click()

    const dialog = page.getByRole('dialog', { name: t('mcp.import.title') })
    await expect(dialog.getByText(t('mcp.import.keychain'), { exact: true })).toBeVisible()
    await expect(dialog.getByText(t('mcp.import.untouched'), { exact: true })).toBeVisible()
    const work = (await state()).spaces.find(({ name }) => name === 'Work')
    await expect(dialog.getByRole('combobox', { name: t('mcp.import.target') })).toHaveValue(
      work?.id ?? 'missing'
    )
    const github = dialog.getByRole('checkbox', {
      name: t('mcp.import.pick', { name: 'github' }),
      exact: true
    })
    await expect(github).toBeChecked()
    await expect(dialog.getByRole('checkbox')).toHaveCount(2)
    await expect(dialog.getByText(t('errors.mcp.importAdded'), { exact: true })).toBeVisible()
    await expect(dialog.getByText(t('errors.mcp.importSse'), { exact: true })).toBeVisible()
    await expect(dialog.getByText(t('mcp.authorizationHint'), { exact: true })).toBeVisible()
    await dialog.getByRole('button', { name: plural('mcp.import.confirm', 2), exact: true }).click()

    await expect(dialog).toBeHidden()
    await expect
      .poll(async () => (await state()).mcpServers.map(({ name }) => name))
      .toEqual(['playwright', 'docs', 'github'])
    const after = await state()
    const imported = after.mcpServers.find(({ name }) => name === 'github')
    expect(imported).toMatchObject({
      transport: 'http',
      url: 'https://api.example.test/mcp/',
      headerName: 'Authorization'
    })
    const docs = after.mcpServers.find(({ name }) => name === 'docs')
    expect(after.spaces.find(({ name }) => name === 'Work')?.mcpServerIds).toEqual([
      docs?.id,
      imported?.id
    ])
    expect(after.spaces.find(({ name }) => name === 'Default')?.mcpServerIds).toEqual([])
    expect(JSON.stringify(after)).not.toContain('fixture-import-value')
    const secrets = await readFile(join(dir, 'user-data', 'test-secrets.json'), 'utf8')
    expect(secrets).toContain(`molylab:mcp-server:${docs?.id ?? 'missing'}`)
    expect(secrets).toContain('fixture-import-value')
    await expect(
      settings.getByText(t('mcp.import.needsSecret', { name: 'github' }), { exact: true })
    ).toBeVisible()
    await expect(settings.getByLabel(t('mcp.header'), { exact: true })).toBeVisible()
    await expect(settings.getByText(t('mcp.authorizationHint'), { exact: true })).toBeVisible()
    // Claude Code keeps its own keys in ~/.claude.json; the import leaves its servers as they were.
    const { mcpServers } = JSON.parse(
      await readFile(join(dir, 'home', '.claude.json'), 'utf8')
    ) as { mcpServers: unknown }
    expect(mcpServers).toEqual((JSON.parse(claudeJson) as { mcpServers: unknown }).mcpServers)
    expect(await readFile(join(dir, 'home', '.codex', 'config.toml'), 'utf8')).toBe(codexToml)
  } finally {
    await close(launched)
  }
})
