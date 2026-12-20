import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import { plural, t } from '../src/renderer/src/strings/t'
import { close, launch, TURN } from './launch'

const TEXT = 'commit and open a PR'

// The first session holds its turn so the reply queues behind it; the second is idle.
async function startSessions(page: Page): Promise<{ id: string; cwd: string }[]> {
  return page.evaluate(async () => {
    const picked = await window.moly.pickRepo()
    if (!picked) throw new Error('Missing fixture repository')
    const state = await window.moly.getState()
    const spaceId = state.spaces[0].id
    const project = await window.moly.addProject({ repoPath: picked.repoPath, spaceId })
    const echoes: Record<string, string[]> = {}
    Object.assign(window, { echoes })
    window.moly.onEvent((event) => {
      if (event.type !== 'chat' || event.item.kind !== 'agent') return
      const text = event.item.content.flatMap((block) =>
        block.type === 'text' ? [block.text] : []
      )
      echoes[event.sessionId] = [...(echoes[event.sessionId] ?? []), text.join('')]
    })
    const started = []
    for (const [title, prompt] of [
      ['Busy', 'HOLD'],
      ['Idle', 'hello']
    ]) {
      const { session, task } = await window.moly.createTask({
        projectId: project.id,
        title,
        agent: 'claude'
      })
      await window.moly.sendPrompt(session.id, prompt)
      started.push({ id: session.id, cwd: task.worktreePath })
    }
    return started
  })
}

const echoesOf = (page: Page, sessionId: string): Promise<string[]> =>
  page.evaluate(
    (id) => (window as unknown as { echoes: Record<string, string[]> }).echoes[id] ?? [],
    sessionId
  )

const pickLabel = (page: Page, sessionId: string): Promise<{ name: string; worktree: string }> =>
  page.evaluate(async (id) => {
    const state = await window.moly.getState()
    const session = state.sessions.find((candidate) => candidate.id === id)
    const task = state.tasks.find((candidate) => candidate.id === session?.taskId)
    if (!session || !task) throw new Error(`Missing session ${id}`)
    return { name: session.name, worktree: task.title }
  }, sessionId)

const openBoard = (page: Page): Promise<void> =>
  page
    .getByRole('group', { name: t('sidebar.boardAndSpaces') })
    .getByRole('button', { name: new RegExp(`^${t('sidebar.boardAll')}`) })
    .click()

test('a reply to a running and an idle session reaches each of them once', async () => {
  const launched = await launch()
  const { page } = launched
  try {
    const [busy, idle] = await startSessions(page)
    await expect.poll(() => echoesOf(page, idle.id), TURN).toContain('echo: hello')
    await openBoard(page)
    for (const { id } of [busy, idle]) {
      const label = t('board.bulk.pick', await pickLabel(page, id))
      await page.getByRole('checkbox', { name: label, exact: true }).first().click()
    }

    await page.getByRole('button', { name: plural('board.bulk.replyTo', 2) }).click()
    const dialog = page.getByRole('dialog', { name: plural('board.bulk.replyTo', 2) })
    await expect(dialog).toContainText(plural('board.bulk.to', 2))
    const message = dialog.getByRole('textbox', { name: t('board.bulk.message') })
    await message.fill(TEXT)
    await message.press('Enter')
    await expect(dialog).toHaveCount(0)
    await expect(page.getByRole('button', { name: t('board.bulk.clear') })).toHaveCount(0)

    const replies = async (id: string): Promise<number> =>
      (await echoesOf(page, id)).filter((text) => text === `echo: ${TEXT}`).length
    await expect.poll(() => replies(idle.id), TURN).toBe(1)
    expect(await replies(busy.id)).toBe(0)
    writeFileSync(join(busy.cwd, 'fake-release'), '')
    await expect.poll(() => replies(busy.id), TURN).toBe(1)

    const transcript = page.getByRole('region', { name: t('chat.transcript') })
    for (const { id } of [busy, idle]) {
      await openBoard(page)
      const label = t('board.bulk.pick', await pickLabel(page, id))
      const row = page
        .locator('.row')
        .filter({ has: page.getByRole('checkbox', { name: label, exact: true }) })
      await row
        .getByRole('button', { name: t('needsYou.seeResult') })
        .or(row.getByRole('button', { name: t('board.openSession', { agent: 'Claude' }) }))
        .click()
      await expect(transcript.getByText(TEXT, { exact: true })).toHaveCount(1, TURN)
      await expect(transcript.getByText(`echo: ${TEXT}`, { exact: true })).toHaveCount(1)
    }
  } finally {
    await close(launched)
  }
})
