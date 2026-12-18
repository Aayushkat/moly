// @vitest-environment jsdom
import { createElement } from 'react'
import { beforeEach, expect, it, vi } from 'vitest'
import { FolderAccessActions } from '../../src/renderer/src/components/FolderAccessActions'
import { MediaSession } from '../../src/renderer/src/components/aui/media-session'
import { useMoly } from '../../src/renderer/src/store'
import type { FolderAccess } from '../../src/shared/types'
import { click, mockMoly, render } from '../fixtures/dom'

let askFolderAccessAgain: ReturnType<typeof vi.fn>
let openFolderAccessSettings: ReturnType<typeof vi.fn>

beforeEach(() => {
  askFolderAccessAgain = vi.fn(async () => undefined)
  openFolderAccessSettings = vi.fn(async () => undefined)
  mockMoly({ askFolderAccessAgain, openFolderAccessSettings })
})

function buttons(access: FolderAccess): HTMLButtonElement[] {
  const { container } = render(
    createElement(
      MediaSession.Provider,
      { value: 's' },
      createElement(FolderAccessActions, { noticeId: 'n', access })
    )
  )
  return [...container.querySelectorAll('button')]
}

it('offers Open settings and Ask again on a folder’s first refusal, both for that notice', async () => {
  const [open, ask] = buttons({ service: 'SystemPolicyDownloadsFolder' })
  expect([open?.textContent, ask?.textContent]).toEqual(['Open settings', 'Ask again'])
  if (!open || !ask) throw new Error('Missing buttons')
  await click(open)
  await click(ask)
  expect(openFolderAccessSettings).toHaveBeenCalledWith('s', 'n')
  expect(askFolderAccessAgain).toHaveBeenCalledWith('s', 'n')
})

it('shows why Ask again failed and offers it again', async () => {
  askFolderAccessAgain.mockRejectedValue(new Error('macOS did not reset access'))
  const [, ask] = buttons({ service: 'SystemPolicyDownloadsFolder' })
  if (!ask) throw new Error('Missing Ask again')
  await click(ask)
  expect(useMoly.getState().actionErrors.s).toBe('macOS did not reset access')
  expect(ask.disabled).toBe(false)
})

it.each<FolderAccess>([
  { service: 'SystemPolicyDownloadsFolder', stage: 'askedAgain' },
  { service: 'SystemPolicyDownloadsFolder', stage: 'stillRefused' },
  { service: 'SystemPolicyAllFiles' }
])('offers only Open settings for %j', (access) => {
  expect(buttons(access).map(({ textContent }) => textContent)).toEqual(['Open settings'])
})
