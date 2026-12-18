import { expect, test, type Page } from '@playwright/test'
import { t } from '../src/renderer/src/strings/t'
import { close, launch, openSpace, seedStartAccount } from './launch'

interface ThreadItem {
  reply: boolean
  top: number
  contentBottom: number
  footerTop: number | null
  footerBottom: number | null
}

async function createTask(page: Page): Promise<void> {
  await page.evaluate(async () => {
    const picked = await window.moly.pickRepo()
    if (!picked) throw new Error('Missing fixture repository')
    const state = await window.moly.getState()
    const project = await window.moly.addProject({
      repoPath: picked.repoPath,
      spaceId: state.spaces[0].id
    })
    await window.moly.createTask({ projectId: project.id, title: 'Reply gaps', agent: 'claude' })
  })
  await openSpace(page, 'Default')
}

const THREAD_LIST = '[role="region"][aria-label] > div'

function threadItems(page: Page): Promise<ThreadItem[]> {
  return page.evaluate((selector) => {
    const list = document.querySelector(selector)
    if (!list) throw new Error('Missing thread')
    return [...list.children].map((item) => {
      const footer = item.querySelector('.message-actions')
      const content = footer?.previousElementSibling ?? item
      return {
        reply: footer !== null,
        top: item.getBoundingClientRect().top,
        contentBottom: content.getBoundingClientRect().bottom,
        footerTop: footer?.getBoundingClientRect().top ?? null,
        footerBottom: footer?.getBoundingClientRect().bottom ?? null
      }
    })
  }, THREAD_LIST)
}

function replyGaps(items: ThreadItem[]): number[] {
  return items.flatMap((item, index) =>
    item.footerBottom !== null && index < items.length - 1
      ? [items[index + 1].top - item.footerBottom]
      : []
  )
}

test('every reply footer has 6px above and 16px below and hovering does not move the chat', async () => {
  const launched = await launch(seedStartAccount)
  const { page } = launched
  try {
    await createTask(page)
    const composer = page.getByRole('textbox', { name: t('chat.composerLabel') })
    const transcript = page.getByRole('region', { name: t('chat.transcript') })
    for (const word of ['first', 'second', 'third']) {
      await composer.fill(`echo ${word}`)
      await composer.press('Enter')
      await expect(transcript.getByText(`echo: echo ${word}`)).toBeVisible()
      await expect(page.getByRole('button', { name: t('chat.stop') })).toHaveCount(0)
    }

    const firstReply = transcript.getByText('echo: echo first')
    await firstReply.scrollIntoViewIfNeeded()
    const rest = await threadItems(page)
    const replies = rest.filter((item) => item.reply)
    expect(replies).toHaveLength(3)
    for (const reply of replies) {
      if (reply.footerTop === null || reply.footerBottom === null)
        throw new Error('Missing reply footer')
      expect(reply.footerTop - reply.contentBottom).toBe(6)
      expect(reply.footerBottom - reply.footerTop).toBe(14)
    }
    const gaps = replyGaps(rest)
    expect(gaps.length).toBeGreaterThanOrEqual(2)
    expect(gaps).toEqual(gaps.map(() => 16))

    await firstReply.hover()
    await expect(transcript.locator('.message-actions').first()).toHaveCSS('opacity', '1')
    expect(await threadItems(page)).toEqual(rest)
    const clearance = await transcript
      .locator('.message-actions')
      .first()
      .evaluate((footer, selector) => {
        const item = footer.closest(`${selector} > *`)
        const next = item?.nextElementSibling?.getBoundingClientRect()
        const button = footer.querySelector('button')?.getBoundingClientRect()
        if (!next || !button) throw new Error('Missing next item or copy button')
        return {
          footer: next.top - footer.getBoundingClientRect().bottom,
          button: next.top - button.bottom
        }
      }, THREAD_LIST)
    expect(clearance.footer).toBe(16)
    expect(clearance.button).toBeGreaterThanOrEqual(12)
  } finally {
    await close(launched)
  }
})

test('a reply the agent is still writing has no footer until it is finished', async () => {
  const launched = await launch(seedStartAccount)
  const { page } = launched
  try {
    await createTask(page)
    const composer = page.getByRole('textbox', { name: t('chat.composerLabel') })
    const transcript = page.getByRole('region', { name: t('chat.transcript') })
    await composer.fill('HOLD reply')
    await composer.press('Enter')
    await expect(transcript.getByText('echo:', { exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: t('chat.stop') })).toBeVisible()
    await expect(transcript.locator('.message-actions')).toHaveCount(0)
  } finally {
    await close(launched)
  }
})
