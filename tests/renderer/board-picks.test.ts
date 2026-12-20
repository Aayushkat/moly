// @vitest-environment jsdom
import { act, createElement } from 'react'
import { beforeEach, expect, it, vi } from 'vitest'
import { defaultState } from '../../src/main/store'
import { Board } from '../../src/renderer/src/components/Board'
import { filterBoard, useMoly } from '../../src/renderer/src/store'
import { plural, t } from '../../src/renderer/src/strings/t'
import { button, change, click, flush, get, mockMoly, render } from '../fixtures/dom'
import { sessionOf, taskOf } from '../fixtures/session'

const initial = useMoly.getState()
beforeEach(() => {
  useMoly.setState(initial, true)
  localStorage.clear()
  mockMoly({ getOptions: vi.fn(async () => []), getSessionIdentity: vi.fn(async () => null) })
})

function setup(): ReturnType<typeof defaultState> {
  const state = defaultState()
  const space = state.spaces[0]
  state.spaces.push({ ...structuredClone(space), id: 'work', name: 'Work', color: 1 })
  state.projects = state.spaces.map((owner) => ({
    id: owner.id,
    spaceId: owner.id,
    name: owner.name,
    slug: owner.id,
    repoPath: `/repos/${owner.id}`,
    secrets: [],
    overrides: {}
  }))
  state.tasks = ['one', 'two', 'check'].map((id) =>
    taskOf(id, { projectId: id === 'two' ? 'work' : space.id })
  )
  state.sessions = state.tasks.map((task) =>
    sessionOf(task.id, { name: task.id, status: 'running', lastActiveAt: '2000-01-01T00:00:00Z' })
  )
  state.sessions[2].checker = { chain: 'c', item: 'i', step: 's', reminders: 0 }
  useMoly.setState({ state })
  return state
}

const pick = (name: string): string => t('board.bulk.pick', { name, worktree: name })

function box(container: ParentNode, label: string): HTMLButtonElement {
  const found = [...container.querySelectorAll<HTMLButtonElement>('[role="checkbox"]')].find(
    (element) => element.getAttribute('aria-label') === label
  )
  if (!found) throw new Error(`Missing box ${label}`)
  return found
}

const showsBar = (container: ParentNode, count: number): boolean =>
  container.textContent?.includes(plural('board.bulk.replyTo', count)) ?? false

const hasBar = (container: ParentNode): boolean =>
  [...container.querySelectorAll('button')].some(
    (element) => element.textContent === t('board.bulk.clear')
  )

it('picks sessions into a bar that counts them, and Escape or Clear drops them', async () => {
  const state = setup()
  const { container } = render(createElement(Board, { state }))
  await flush()
  expect(hasBar(container)).toBe(false)

  await click(box(container, pick('one')))
  await click(box(container, pick('two')))
  expect(box(container, pick('one')).getAttribute('aria-checked')).toBe('true')
  expect(showsBar(container, 2)).toBe(true)

  await act(async () => {
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', cancelable: true }))
  })
  expect(hasBar(container)).toBe(false)
  expect(box(container, pick('one')).getAttribute('aria-checked')).toBe('false')

  await click(box(container, pick('one')))
  await click(button(container, t('board.bulk.clear')))
  expect(hasBar(container)).toBe(false)
})

it('a session that cannot be picked keeps an unticked box and says why in its line', async () => {
  const state = setup()
  const { container } = render(createElement(Board, { state }))
  await flush()
  const checker = box(
    container,
    t('board.bulk.cannotPick', {
      name: 'check',
      worktree: 'check',
      reason: t('board.bulk.reason.checker')
    })
  )
  expect(checker.getAttribute('aria-disabled')).toBe('true')
  await click(checker)
  expect(checker.getAttribute('aria-checked')).toBe('false')
  expect(hasBar(container)).toBe(false)
  expect(checker.closest('li')?.textContent).toContain(t('board.bulk.reason.checker'))
})

it('a space filter clears the picks', async () => {
  const state = setup()
  const { container } = render(createElement(Board, { state }))
  await flush()
  await click(box(container, pick('one')))
  await click(box(container, pick('two')))
  await act(async () => filterBoard('work'))
  expect(useMoly.getState().boardPicks).toEqual([])
  expect(hasBar(container)).toBe(false)
})

it('a pick that stops being eligible is dropped and does not come back ticked', async () => {
  const state = setup()
  const { container, rerender } = render(createElement(Board, { state }))
  await flush()
  await click(box(container, pick('one')))
  await click(box(container, pick('two')))
  const withChecker = (checker: boolean): typeof state => ({
    ...state,
    sessions: state.sessions.map((session) =>
      session.id === 'two'
        ? {
            ...session,
            checker: checker ? { chain: 'c', item: 'i', step: 's', reminders: 0 } : undefined
          }
        : session
    )
  })
  for (const next of [withChecker(true), withChecker(false)]) {
    await act(async () => useMoly.setState({ state: next }))
    rerender(createElement(Board, { state: next }))
    await flush()
  }
  expect(box(container, pick('two')).getAttribute('aria-checked')).toBe('false')
  expect(useMoly.getState().boardPicks).toEqual(['one'])
  expect(showsBar(container, 1)).toBe(true)
})

function replyDialog(container: ParentNode): HTMLDialogElement | null {
  return container.querySelector('dialog')
}

async function openReply(container: HTMLElement, text: string): Promise<HTMLDialogElement> {
  await click(box(container, pick('one')))
  await click(box(container, pick('two')))
  await click(button(container, plural('board.bulk.replyTo', 2)))
  const dialog = replyDialog(container)
  if (!dialog) throw new Error('Missing reply dialog')
  await change(get(dialog, 'textarea'), text)
  return dialog
}

it('sends once to each pick however often Enter is pressed during the send, then keeps only the failed one with the text', async () => {
  const state = setup()
  let release = (): void => {}
  const gate = new Promise<void>((resolve) => (release = resolve))
  const sendPrompt = vi.fn(async (sessionId: string) => {
    await gate
    if (sessionId === 'two')
      throw new Error("Error invoking remote method 'sendPrompt': Error: Session two is offline")
    return {}
  })
  mockMoly({
    getOptions: vi.fn(async () => []),
    getSessionIdentity: vi.fn(async () => null),
    sendPrompt
  })
  const { container } = render(createElement(Board, { state }))
  await flush()
  const dialog = await openReply(container, ' commit and open a PR ')

  const enter = (): boolean =>
    get(dialog, 'textarea').dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
    )
  await act(async () => {
    enter()
    enter()
  })
  await act(async () => enter())
  expect(button(dialog, t('board.bulk.sending')).disabled).toBe(true)
  await act(async () => release())

  expect(sendPrompt.mock.calls).toEqual([
    ['one', 'commit and open a PR'],
    ['two', 'commit and open a PR']
  ])
  expect(replyDialog(container)).toBe(dialog)
  expect(useMoly.getState().boardPicks).toEqual(['two'])
  expect(get(dialog, 'textarea').value).toBe(' commit and open a PR ')
  expect(dialog.textContent).toContain(t('board.bulk.partial', { sent: 1, total: 2 }))
  expect(dialog.textContent).toContain(
    t('board.bulk.failure', { name: 'two', message: 'Session two is offline' })
  )
  expect(dialog.querySelectorAll('li')).toHaveLength(1)

  sendPrompt.mockImplementation(async () => ({}))
  await click(button(dialog, t('board.bulk.send')))
  expect(sendPrompt).toHaveBeenLastCalledWith('two', 'commit and open a PR')
  expect(replyDialog(container)).toBeNull()
  expect(useMoly.getState().boardPicks).toEqual([])
})

it('a removed or no longer eligible recipient drops out before sending', async () => {
  const state = setup()
  const sendPrompt = vi.fn(async () => ({}))
  mockMoly({
    getOptions: vi.fn(async () => []),
    getSessionIdentity: vi.fn(async () => null),
    sendPrompt
  })
  const { container, rerender } = render(createElement(Board, { state }))
  await flush()
  const dialog = await openReply(container, 'go')

  await click(button(dialog, t('board.bulk.remove', { name: 'one', worktree: 'one' })))
  expect(useMoly.getState().boardPicks).toEqual(['two'])
  const checked = structuredClone(state)
  checked.sessions[1].checker = { chain: 'c', item: 'i', step: 's', reminders: 0 }
  await act(async () => {
    useMoly.setState({ state: checked })
    rerender(createElement(Board, { state: checked }))
  })
  expect(replyDialog(container)).toBeNull()
  expect(sendPrompt).not.toHaveBeenCalled()
})
