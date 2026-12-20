import { expect, test, type ElectronApplication, type Locator } from '@playwright/test'
import { plural, t } from '../src/renderer/src/strings/t'
import { close, launch, openSpace, waitForAgentStart } from './launch'

async function paste(app: ElectronApplication, composer: Locator, text: string): Promise<void> {
  await app.evaluate(({ clipboard }, copied) => clipboard.writeText(copied), text)
  await composer.focus()
  await composer.press('ControlOrMeta+V')
}

// Drops text at the right end of the input's first line, as dropped from another app.
async function dropOnFirstLine(composer: Locator, text: string): Promise<void> {
  const box = await composer.boundingBox()
  if (!box) throw new Error('The composer is not on screen')
  const dataTransfer = await composer.evaluateHandle((_, dropped) => {
    const transfer = new DataTransfer()
    transfer.setData('text/plain', dropped)
    return transfer
  }, text)
  await composer.dispatchEvent('drop', {
    dataTransfer,
    clientX: box.x + box.width - 24,
    clientY: box.y + 14
  })
}

test('pasted and dropped text loses its hidden characters, says so in its own chat until sent, and clean text passes as is', async () => {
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
        title: 'Hidden characters',
        agent: 'claude'
      })
      const second = await window.moly.createTask({
        projectId: project.id,
        title: 'Second hidden characters session',
        agent: 'claude'
      })
      return { sessionId: session.id, secondSessionId: second.session.id }
    })
    await openSpace(page, 'Default')
    await waitForAgentStart(page, secondSessionId)
    await page.locator(`[data-sidebar-id="${sessionId}"]`).click()
    await waitForAgentStart(page, sessionId)
    const composer = page.getByRole('textbox', { name: t('chat.composerLabel') })
    const line = page.locator('.composer').getByRole('status')
    const kinds = ['tag', 'direction', 'zero-width'] as const

    await paste(app, composer, 'a\u200Bb\u202Ec\u{E0041}')
    await expect(composer).toHaveValue('abc')
    await expect(line).toHaveText(
      plural('chat.hiddenRemoved', 3) +
        kinds.map((kind) => t(`chat.hiddenKinds.${kind}`)).join(', ')
    )
    await page.locator(`[data-sidebar-id="${secondSessionId}"]`).click()
    await expect(line).toHaveCount(0)
    await page.locator(`[data-sidebar-id="${sessionId}"]`).click()
    await expect(line).toContainText(plural('chat.hiddenRemoved', 3))
    await line.getByRole('button', { name: t('chat.hiddenDismiss') }).click()
    await expect(line).toHaveCount(0)
    await expect(composer).toHaveValue('abc')

    await composer.fill('')
    await paste(app, composer, 'ok \u{1F469}\u200D\u{1F4BB}')
    await expect(composer).toHaveValue('ok \u{1F469}\u200D\u{1F4BB}')
    await expect(line).toHaveCount(0)

    await composer.fill('xy\n\nzz')
    await dropOnFirstLine(composer, 'a\u200Bb')
    await expect(composer).toHaveValue('xyab\n\nzz')
    await expect(line).toContainText(plural('chat.hiddenRemoved', 1))
    await composer.press('Enter')
    await expect(composer).toHaveValue('')
    await expect(line).toHaveCount(0)
  } finally {
    await close(launched)
  }
})
