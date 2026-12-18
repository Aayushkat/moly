import { expect, test, type ElectronApplication, type Locator, type Page } from '@playwright/test'
import { t } from '../src/renderer/src/strings/t'
import { solidPng } from '../tests/fixtures/png'
import { close, launch, openSpace, waitForAgentStart } from './launch'

type Counted = typeof globalThis & { pngReads: number }

function copyImage(app: ElectronApplication, width: number, height: number): Promise<void> {
  return app.evaluate(
    ({ clipboard, ClipboardItem }, bytes) =>
      clipboard.write([
        new ClipboardItem({ 'image/png': new Blob([new Uint8Array(bytes)], { type: 'image/png' }) })
      ]),
    [...solidPng(width, height)]
  )
}

// The test window is never focused by the OS, and asking the OS for focus is unreliable on a busy
// machine; the window itself reports focus and fires the events Moly listens to.
function bringToFront(app: ElectronApplication): Promise<void> {
  return app.evaluate(({ BrowserWindow }) => {
    const [window] = BrowserWindow.getAllWindows()
    window.isFocused = () => false
    window.emit('blur')
    window.isFocused = () => true
    window.emit('focus')
  })
}

// Counts the PNG reads that have taken the clipboard's bytes. A check reads once, and once more
// when it offers; checks never overlap, so a read from a later check means the earlier one is done.
function countPngReads(app: ElectronApplication): Promise<void> {
  return app.evaluate(({ clipboard }) => {
    const counted = globalThis as Counted
    counted.pngReads = 0
    const read = clipboard.read.bind(clipboard)
    clipboard.read = async () => {
      const items = await read()
      for (const item of items) {
        const getType = item.getType.bind(item)
        Object.defineProperty(item, 'getType', {
          value: async (type: string) => {
            const value = await getType(type)
            if (type === 'image/png') counted.pngReads++
            return value
          }
        })
      }
      return items
    }
  })
}

const pngReads = (app: ElectronApplication): Promise<number> =>
  app.evaluate(() => (globalThis as Counted).pngReads)

const thumbnail = (page: Page): Locator =>
  page.locator('.composer').getByAltText(t('images.thumbnail'))

const chip = (number: number): string => `[${t('images.chip', { number })}] `

// A third read comes from a check that began after the first one ended, whether or not the
// image was offered again; an offer stays until it is dismissed.
async function expectNotOfferedAgain(app: ElectronApplication, row: Locator): Promise<void> {
  const before = await pngReads(app)
  await expect(async () => {
    await bringToFront(app)
    expect(await pngReads(app)).toBeGreaterThanOrEqual(before + 3)
  }).toPass()
  await expect(row).toHaveCount(0)
}

test('a clipboard image attaches like ⌘V, clears the offer in another chat after Attach and a fresh check, hides on typing and stays dismissed', async () => {
  const launched = await launch()
  const { app, page } = launched
  try {
    const { sessionId, secondSessionId } = await page.evaluate(async () => {
      const picked = await window.moly.pickRepo()
      if (!picked) throw new Error('Missing fixture repository')
      const state = await window.moly.getState()
      const project = await window.moly.addProject({
        repoPath: picked.repoPath,
        spaceId: state.spaces[0].id
      })
      const { session } = await window.moly.createTask({
        projectId: project.id,
        title: 'Clipboard offer',
        agent: 'claude'
      })
      const second = await window.moly.createTask({
        projectId: project.id,
        title: 'Second clipboard session',
        agent: 'claude'
      })
      return { sessionId: session.id, secondSessionId: second.session.id }
    })
    await openSpace(page, 'Default')
    await waitForAgentStart(page, secondSessionId)
    await page.locator(`[data-sidebar-id="${sessionId}"]`).click()
    await waitForAgentStart(page, sessionId)
    await countPngReads(app)
    const row = page.getByRole('group', { name: t('images.offer.title') })
    const composer = page.getByRole('textbox', { name: t('chat.composerLabel') })

    await copyImage(app, 24, 12)
    await bringToFront(app)
    await expect(row).toContainText(t('images.offer.size', { width: 24, height: 12 }))
    await page.locator(`[data-sidebar-id="${secondSessionId}"]`).click()
    await expect(row).toContainText(t('images.offer.size', { width: 24, height: 12 }))
    await page.locator(`[data-sidebar-id="${sessionId}"]`).click()

    await row.getByRole('button', { name: t('images.offer.attach') }).click()
    await expect(row).toHaveCount(0)
    await expect(composer).toHaveValue(chip(1))
    await page.locator(`[data-sidebar-id="${secondSessionId}"]`).click()
    await expect(composer).toHaveValue('')
    await expectNotOfferedAgain(app, row)
    await expect(thumbnail(page)).toHaveCount(0)
    await page.locator(`[data-sidebar-id="${sessionId}"]`).click()
    await expect(composer).toHaveValue(chip(1))
    const attached = await thumbnail(page).getAttribute('src')
    if (!attached) throw new Error('The attached image has no thumbnail source')

    await composer.focus()
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.paste())
    await expect(composer).toHaveValue(chip(1) + chip(2))
    await expect(thumbnail(page).nth(1)).toHaveAttribute('src', attached)

    await copyImage(app, 18, 9)
    await bringToFront(app)
    await expect(row).toContainText(t('images.offer.size', { width: 18, height: 9 }))
    await composer.press('x')
    await expect(row).toHaveCount(0)
    await expect(composer).toHaveValue(chip(1) + chip(2) + 'x')
    await expectNotOfferedAgain(app, row)

    await copyImage(app, 30, 20)
    await bringToFront(app)
    await expect(row).toContainText(t('images.offer.size', { width: 30, height: 20 }))
    await row.getByRole('button', { name: t('images.offer.dismiss') }).click()
    await expect(row).toHaveCount(0)
    await expect(thumbnail(page)).toHaveCount(2)
    await expectNotOfferedAgain(app, row)
  } finally {
    await close(launched)
  }
})
