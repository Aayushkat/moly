import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, test, type ElectronApplication, type Locator, type Page } from '@playwright/test'
import { defaultState } from '../src/main/store'
import { ru } from '../src/renderer/src/strings/ru'
import { t } from '../src/renderer/src/strings/t'
import { close, launch } from './launch'

function requireRussian(text: string | undefined): string {
  if (!text) throw new Error('A Russian string this test reads is missing from ru.ts')
  return text
}

const english = {
  menu: [t('menu.file'), t('settings.title')],
  general: t('settings.general'),
  language: t('settings.language')
}

const russian = {
  menu: [requireRussian(ru.menu?.file), requireRussian(ru.settings?.title)],
  general: requireRussian(ru.settings?.general),
  language: requireRussian(ru.settings?.language)
}

// The File menu's label, next after the app menu, and the Settings item's: only a rebuild of the
// whole menu changes both.
function menuLabels(app: ElectronApplication): Promise<(string | undefined)[]> {
  return app.evaluate(({ Menu }) => {
    const menu = Menu.getApplicationMenu()
    return [menu?.items[1]?.label, menu?.getMenuItemById('settings')?.label]
  })
}

function generalPage(page: Page, name: string): Locator {
  return page.getByRole('region', { name, exact: true })
}

async function pickLanguage(page: Page, from: string, choice: string): Promise<void> {
  await page.getByRole('button', { name: from, exact: true }).click()
  await page
    .getByRole('menu', { name: from, exact: true })
    .getByRole('menuitemradio', { name: choice, exact: true })
    .click()
}

test('switching to Russian and back redraws the window and the app menu without a restart', async () => {
  // English from the start, whatever the Mac's own language.
  const launched = await launch(async (dir) => {
    const state = defaultState()
    state.settings.language = 'en'
    await mkdir(join(dir, 'user-data'), { recursive: true })
    await writeFile(join(dir, 'user-data', 'state.json'), JSON.stringify(state))
  })
  const { app, page } = launched
  try {
    await app.evaluate(({ Menu }) =>
      Menu.getApplicationMenu()?.getMenuItemById('settings')?.click()
    )
    await expect(generalPage(page, english.general)).toBeVisible()
    expect(await menuLabels(app)).toEqual(english.menu)

    await pickLanguage(page, english.language, 'Русский')
    await expect(generalPage(page, russian.general)).toBeVisible()
    await expect.poll(() => menuLabels(app)).toEqual(russian.menu)

    await pickLanguage(page, russian.language, 'English')
    await expect(generalPage(page, english.general)).toBeVisible()
    await expect(page.getByRole('button', { name: english.language, exact: true })).toBeVisible()
    await expect.poll(() => menuLabels(app)).toEqual(english.menu)
  } finally {
    await close(launched)
  }
})
