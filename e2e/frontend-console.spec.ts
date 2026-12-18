import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import { openFixture } from './frontend-fixture'

test('console errors wait for the click', async () => {
  test.setTimeout(180000)
  const fixture = await openFixture()
  try {
    const { page } = fixture.launched
    await page.evaluate(() => {
      const prompts: { sessionId: string; text: string }[] = []
      Object.assign(window, { consolePrompts: prompts })
      window.moly.onEvent((event) => {
        if (event.type === 'chat' && event.item.kind === 'user')
          prompts.push({
            sessionId: event.sessionId,
            text: event.item.content
              .flatMap((part) => (part.type === 'text' ? [part.text] : []))
              .join('')
          })
      })
    })
    const prompts = (): Promise<string[]> =>
      page.evaluate(async (taskId) => {
        const session = (await window.moly.getState()).sessions.find((s) => s.id === taskId)
        return (
          window as unknown as { consolePrompts: { sessionId: string; text: string }[] }
        ).consolePrompts
          .filter((prompt) => prompt.sessionId === session?.id)
          .map(({ text }) => text)
      }, fixture.sessionId)
    const panel = page.getByRole('region', { name: 'Preview', exact: true })
    const dock = page.getByRole('region', { name: 'Frontend pins' })
    await panel.getByRole('button', { name: 'Frontend', exact: true }).click()
    const select = dock.getByRole('button', { name: 'Select' })
    await select.click()
    await fixture.preview.click('[data-testid=title]')
    await dock.getByRole('textbox', { name: 'Note for pin 1' }).fill('HOLD')
    await dock.getByRole('button', { name: 'Send', exact: true }).click()
    await expect.poll(() => prompts().then((items) => items.length)).toBe(1)
    await expect
      .poll(() =>
        page.evaluate(
          async (taskId) =>
            (await window.moly.getState()).frontendTurns.some(
              (turn) => turn.taskId === taskId && turn.endedAt === null
            ),
          fixture.taskId
        )
      )
      .toBe(true)
    await fixture.preview.eval('console.error("during")')
    await writeFile(join(fixture.worktree, 'fake-release'), '')
    const replies = dock.getByRole('list', { name: 'Replies' })
    await expect(replies.getByRole('listitem').first()).toContainText('during')
    await replies.getByRole('button', { name: 'Dismiss', exact: true }).click()
    await expect(replies).not.toContainText('during')

    if ((await select.getAttribute('aria-pressed')) !== 'true') await select.click()
    await fixture.preview.click('[data-testid=lead]')
    const pin = dock.getByRole('listitem', { name: 'Pin 1', exact: true })
    await expect(pin).toContainText('src/App.tsx:')
    await expect(pin).not.toContainText('(unverified)')
    await dock.getByRole('button', { name: 'Edit pin 1' }).click()
    const inspector = page.getByRole('region', { name: 'Inspector for pin 1' })
    await inspector.getByLabel('Font size').selectOption('base')
    await inspector.getByRole('button', { name: 'Apply', exact: true }).click()
    await expect(inspector.getByRole('status')).toHaveText('Written to src/App.tsx')
    await fixture.preview.eval('console.error("after-apply")')
    const consoleErrors = dock.getByRole('region', { name: 'Console errors', exact: true })
    await expect(consoleErrors).toContainText('Console errors after the edit')
    await expect(consoleErrors).toContainText('after-apply')
    expect(await prompts()).toHaveLength(1)
    await consoleErrors.getByRole('button', { name: 'Send to agent', exact: true }).click()
    await expect.poll(() => prompts().then((items) => items.length)).toBe(2)
    expect((await prompts()).at(-1)).toContain('after-apply')
    await expect(dock).not.toContainText('after-apply')
  } finally {
    await fixture.close()
  }
})
