import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import type { ChatItem } from '../src/shared/types'
import { openFixture, type FixtureRun } from './frontend-fixture'

interface Recorded {
  agent: Record<string, { sessionId: string; text: string }>
  turnEnds: Record<string, string>
}

// Agent replies and turn ends of every session, from the moment it is installed.
async function recordChats(page: Page): Promise<void> {
  await page.evaluate(() => {
    const recorded: Recorded = { agent: {}, turnEnds: {} }
    Object.assign(window, { recordedChats: recorded })
    const textOf = (item: Extract<ChatItem, { kind: 'agent' | 'thought' }>): string =>
      item.content.flatMap((part) => (part.type === 'text' ? [part.text] : [])).join('')
    window.moly.onEvent((event) => {
      if (!('sessionId' in event)) return
      if (event.type === 'chat' && event.item.kind === 'agent')
        recorded.agent[event.item.id] = { sessionId: event.sessionId, text: textOf(event.item) }
      if (event.type === 'chat-append' && recorded.agent[event.itemId])
        recorded.agent[event.itemId].text += event.text
      if (event.type === 'chat' && event.item.kind === 'turn-end')
        recorded.turnEnds[event.item.id] = event.sessionId
    })
  })
}

async function chatOf(
  page: Page,
  sessionId: string
): Promise<{ replies: string[]; turnEnds: number }> {
  return page.evaluate((sessionId) => {
    const { agent, turnEnds } = (window as unknown as { recordedChats: Recorded }).recordedChats
    return {
      replies: Object.values(agent)
        .filter((reply) => reply.sessionId === sessionId)
        .map(({ text }) => text),
      turnEnds: Object.values(turnEnds).filter((id) => id === sessionId).length
    }
  }, sessionId)
}

async function frontendSessionId(page: Page, taskId: string): Promise<string | undefined> {
  return page.evaluate(
    async (taskId) =>
      (await window.moly.getState()).sessions.find((session) => session.id === taskId)?.id,
    taskId
  )
}

function previewVisible(fixture: FixtureRun): Promise<boolean | undefined> {
  return fixture.launched.app.evaluate(({ BrowserWindow, WebContentsView }, url) => {
    const views = BrowserWindow.getAllWindows().flatMap((window) => window.contentView.children)
    return views
      .find((view) => view instanceof WebContentsView && view.webContents.getURL() === url)
      ?.getVisible()
  }, fixture.url)
}

test('batch send', async () => {
  test.setTimeout(180000)
  const fixture = await openFixture()
  try {
    const { page } = fixture.launched
    await recordChats(page)
    const panel = page.getByRole('region', { name: 'Preview', exact: true })
    const dock = page.getByRole('region', { name: 'Frontend pins' })
    const pins = dock.getByRole('listitem', { name: /^Pin \d+$/ })
    const pin = (n: number): ReturnType<typeof dock.getByRole> =>
      dock.getByRole('listitem', { name: `Pin ${n}`, exact: true })
    const select = dock.getByRole('button', { name: 'Select' })
    const send = dock.getByRole('button', { name: 'Send', exact: true })
    const status = dock.getByRole('status').last()

    await panel.getByRole('button', { name: 'Frontend', exact: true }).click()
    await select.click()
    await expect(select).toHaveAttribute('aria-pressed', 'true')
    await fixture.preview.click('[data-testid=title]')
    await expect(pin(1)).toContainText('h1.text-2xl')
    await fixture.preview.click('[data-testid=lead]')
    await expect(pin(2)).toContainText('p.text-sm')
    await fixture.preview.click('[data-testid=counter]')
    await expect(pin(3)).toContainText('button')
    await dock.getByRole('textbox', { name: 'Note for pin 1' }).fill('Make it bigger')
    await send.click()
    await expect(pins).toHaveCount(0)
    let sessionId: string | undefined
    await expect
      .poll(async () => (sessionId = await frontendSessionId(page, fixture.sessionId)))
      .toBeDefined()
    if (!sessionId) throw new Error('Missing frontend session')
    const frontend = sessionId
    await expect
      .poll(() => chatOf(page, frontend))
      .toEqual({ replies: ['frontend-batch: pins=3 images=0'], turnEnds: 1 })
    const name = await page.evaluate(
      async (id) =>
        (await window.moly.getState()).sessions.find((session) => session.id === id)?.name,
      frontend
    )
    await expect(
      page.getByRole('navigation').getByRole('button', { name: `Menu for ${name}` })
    ).toBeVisible()

    const list = await fixture.preview.eval<{
      x: number
      y: number
      width: number
      height: number
    }>(
      `(() => {
        const { x, y, width, height } = document.querySelector('[data-testid=list]').getBoundingClientRect();
        return { x, y, width, height };
      })()`
    )
    await fixture.preview.drag(
      { x: Math.round(list.x + 10), y: Math.round(list.y + 4) },
      { x: Math.round(list.x + list.width - 10), y: Math.round(list.y + list.height - 4) },
      ['shift']
    )
    await expect(pin(1)).toContainText('Crop')
    await dock.getByRole('button', { name: 'Whole page' }).click()
    await expect(pin(2)).toContainText('Snapshot')
    await send.click()
    await expect(pins).toHaveCount(0)
    await expect
      .poll(async () => (await chatOf(page, frontend)).replies.at(-1))
      .toBe('frontend-batch: pins=2 images=2')
    expect((await chatOf(page, frontend)).turnEnds).toBe(2)

    await fixture.preview.click('[data-testid=title]')
    await dock.getByRole('textbox', { name: 'Note for pin 1' }).fill('HOLD')
    await send.click()
    await expect(status).toHaveText('Running')
    await fixture.preview.click('[data-testid=lead]')
    await send.click()
    await expect(status).toHaveText('Running·1 queued')
    expect((await chatOf(page, frontend)).turnEnds).toBe(2)
    await writeFile(join(fixture.worktree, 'fake-release'), '')
    await expect.poll(() => chatOf(page, frontend)).toMatchObject({ turnEnds: 4 })
    expect((await chatOf(page, frontend)).replies.slice(-2)).toEqual([
      'frontend-batch: pins=1 images=0',
      'frontend-batch: pins=1 images=0'
    ])
    await expect(status).toHaveText('Idle')

    expect(await previewVisible(fixture)).toBe(true)
    await dock.getByRole('button', { name: 'Model and effort' }).click()
    await expect(page.getByRole('dialog', { name: 'Model and effort' })).toBeVisible()
    await expect.poll(() => previewVisible(fixture)).toBe(false)
    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog', { name: 'Model and effort' })).toBeHidden()
    await expect.poll(() => previewVisible(fixture)).toBe(true)
  } finally {
    await fixture.close()
  }
})
