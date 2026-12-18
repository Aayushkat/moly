import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import { openFixture } from './frontend-fixture'

test('revert a batch', async () => {
  test.setTimeout(180000)
  const fixture = await openFixture()
  try {
    const { page } = fixture.launched
    const added = join(fixture.worktree, 'src/added.txt')
    const panel = page.getByRole('region', { name: 'Preview', exact: true })
    const dock = page.getByRole('region', { name: 'Frontend pins' })
    const replies = dock.getByRole('list', { name: 'Replies' }).getByRole('listitem')
    const send = dock.getByRole('button', { name: 'Send', exact: true })
    const pinWithNote = async (note: string): Promise<void> => {
      const select = dock.getByRole('button', { name: 'Select' })
      if ((await select.getAttribute('aria-pressed')) !== 'true') await select.click()
      await expect(select).toHaveAttribute('aria-pressed', 'true')
      await fixture.preview.click('[data-testid=title]')
      await dock.getByRole('textbox', { name: 'Note for pin 1' }).fill(note)
      await send.click()
    }

    await panel.getByRole('button', { name: 'Frontend', exact: true }).click()
    await pinWithNote('WRITE src/added.txt')
    await expect(replies).toHaveCount(1)
    await expect(replies.first()).toContainText('1 file')
    expect(await readFile(added, 'utf8')).toBe('src/added.txt\n')

    await replies.first().getByRole('button', { name: 'Revert', exact: true }).click()
    await expect(replies.first()).toContainText('Reverted')
    await expect.poll(() => readFile(added, 'utf8').catch(() => null)).toBeNull()

    await pinWithNote('WRITE src/added.txt')
    await expect(replies).toHaveCount(2)
    await expect(replies.first()).toContainText('1 file')
    await expect(replies.first()).toContainText(
      'after: The user intentionally reverted your earlier frontend batch that changed src/added.txt.'
    )
    await writeFile(added, 'edited by hand\n')
    await replies.first().getByRole('button', { name: 'Revert', exact: true }).click()
    await expect(page.getByRole('alert')).toContainText(
      'These files changed after the batch, so nothing was reverted: src/added.txt'
    )
    expect(await readFile(added, 'utf8')).toBe('edited by hand\n')

    await pinWithNote('RM src/added.txt')
    await expect(replies).toHaveCount(3)
    await expect(replies.first()).toContainText('1 file')
    await expect(replies.first()).toContainText('frontend-batch: pins=1 images=0')
    await expect(replies.first()).not.toContainText('intentionally reverted')
    await expect.poll(() => readFile(added, 'utf8').catch(() => null)).toBeNull()
    await replies.first().getByRole('button', { name: 'Revert', exact: true }).click()
    await expect.poll(() => readFile(added, 'utf8').catch(() => null)).toBe('edited by hand\n')
  } finally {
    await fixture.close()
  }
})
