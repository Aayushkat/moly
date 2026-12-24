import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import { defaultState } from '../src/main/store'
import { t } from '../src/renderer/src/strings/t'
import { fixtureBin, fixturePath } from './host'
import { close, launch } from './launch'

test('connects the login gh already has without a browser, and disconnects it', async () => {
  const launched = await launch(async (dir) => {
    const folder = join(dir, 'terminal-gh')
    await mkdir(folder)
    await writeFile(join(folder, '.stub-token'), 'fake')
    const entry = { state: 'success', login: 'cat', scopes: 'repo, workflow' }
    await writeFile(
      join(folder, '.stub-hosts.json'),
      JSON.stringify({ hosts: { 'github.com': [entry] } })
    )
    const state = defaultState()
    state.settings.language = 'en'
    await mkdir(join(dir, 'user-data'), { recursive: true })
    await writeFile(join(dir, 'user-data', 'state.json'), JSON.stringify(state))
    return {
      MOLY_RESOLVING_SHELL_ENV: '1',
      MOLY_ACCOUNTS_ROOT: join(dir, 'accounts'),
      PATH: fixturePath([fixtureBin()]),
      GH_CONFIG_DIR: folder
    }
  })
  const { page } = launched
  try {
    await page.getByRole('button', { name: t('settings.title'), exact: true }).click()
    await page
      .getByRole('navigation', { name: t('settings.sidebar') })
      .getByRole('button', { name: t('settings.accounts'), exact: true })
      .click()
    const github = page.getByRole('region', { name: t('accounts.github'), exact: true })
    const connect = github.getByRole('button', { name: t('accounts.ghConnect', { login: 'cat' }) })
    await connect.click()
    const row = github.getByRole('listitem')
    await expect(row).toContainText('cat')
    await expect(row).toContainText(t('accounts.signedIn'))
    await expect(connect).toHaveCount(0)

    const disconnect = row.getByRole('button', { name: t('accounts.disconnect') })
    await disconnect.click()
    await expect(row).toContainText(t('accounts.disconnectConfirm'))
    await disconnect.click()
    await expect(row).toHaveCount(0)
    await expect(connect).toBeVisible()
  } finally {
    await close(launched)
  }
})
