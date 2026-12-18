// @vitest-environment jsdom
import { act, createElement } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { defaultState } from '../../src/main/store'
import { ResumeNotice } from '../../src/renderer/src/components/ResumeNotice'
import { apply, useMoly } from '../../src/renderer/src/store'
import { t } from '../../src/renderer/src/strings/t'
import { sessionOf, taskOf } from '../fixtures/session'
import { button, click, mockMoly, render } from '../fixtures/dom'

beforeEach(() => {
  vi.useFakeTimers()
  useMoly.setState(useMoly.getInitialState(), true)
  mockMoly({
    openSession: async () => [],
    getOptions: async () => [],
    getSessionIdentity: async () => null
  })
  apply({
    type: 'state',
    state: {
      ...defaultState(),
      tasks: [taskOf('task')],
      sessions: [
        sessionOf('a', { taskId: 'task', name: 'Build' }),
        sessionOf('b', { taskId: 'task', name: 'Review' })
      ]
    }
  })
})
afterEach(() => vi.useRealTimers())

it.each([
  ['restart', 'after a restart'],
  ['connection', 'after the connection came back'],
  ['sleep', 'after sleep'],
  ['process', 'after an agent interruption']
] as const)('shows %s continuations and opens a named session', async (reason, phrase) => {
  apply({ type: 'sessions-continued', reason, sessionIds: ['a'] })
  apply({ type: 'sessions-continued', reason, sessionIds: ['b', 'a'] })
  const { container } = render(createElement(ResumeNotice))
  expect(container.textContent).toContain(`2 sessions continued ${phrase}`)
  await click(button(container, t('resumeNotice.view')))
  await click(button(container, 'Review'))
  expect(useMoly.getState().selectedSessionId).toBe('b')
})

it('expires after six seconds, stays while expanded, and closes with its dismiss button', async () => {
  apply({ type: 'sessions-continued', reason: 'restart', sessionIds: ['a'] })
  const { container } = render(createElement(ResumeNotice))
  expect(container.textContent).toContain('1 session continued after a restart')
  await act(async () => {
    await vi.advanceTimersByTimeAsync(6000)
  })
  expect(container.textContent).toBe('')
  act(() => apply({ type: 'sessions-continued', reason: 'sleep', sessionIds: ['a'] }))
  await click(button(container, t('resumeNotice.view')))
  await act(async () => {
    await vi.advanceTimersByTimeAsync(60_000)
  })
  expect(container.textContent).toContain('Build')
  await click(button(container, t('resumeNotice.close')))
  expect(container.textContent).toBe('')
})

it('cleans up its timeout when unmounted', () => {
  apply({ type: 'sessions-continued', reason: 'restart', sessionIds: ['a'] })
  const { unmount } = render(createElement(ResumeNotice))
  unmount()
  expect(vi.getTimerCount()).toBe(0)
})

it('uses shared card and button styles and replaces the previous wave', () => {
  apply({ type: 'sessions-continued', reason: 'restart', sessionIds: ['a'] })
  apply({ type: 'sessions-continued', reason: 'restart', sessionIds: ['b'] })
  const { container } = render(createElement(ResumeNotice))
  expect(container.querySelector('aside')?.classList.contains('card')).toBe(true)
  for (const button of container.querySelectorAll('button')) {
    expect(button.classList.contains('btn')).toBe(true)
    expect(button.classList.contains('btn-ghost')).toBe(true)
  }
  expect(useMoly.getState().resumeNotices[0]?.sessionIds).toEqual(['b'])
})

it('keeps both reasons from one recovery wave and dismisses them independently', async () => {
  apply({ type: 'sessions-continued', reason: 'restart', sessionIds: ['a'] })
  apply({ type: 'sessions-continued', reason: 'sleep', sessionIds: ['b'] })
  const { container } = render(createElement(ResumeNotice))
  const notices = container.querySelectorAll('aside')
  expect(notices).toHaveLength(2)
  expect(notices[0].textContent).toContain('after a restart')
  expect(notices[1].textContent).toContain('after sleep')
  await click(button(notices[0], t('resumeNotice.view')))
  await click(button(notices[1], t('resumeNotice.close')))
  expect(container.textContent).toContain('Build')
  expect(container.textContent).not.toContain('after sleep')
  await act(async () => {
    await vi.advanceTimersByTimeAsync(6000)
  })
  expect(container.textContent).toContain('Build')
})

it('reserves layout space instead of covering the composer', () => {
  apply({ type: 'sessions-continued', reason: 'restart', sessionIds: ['a'] })
  const { container } = render(createElement(ResumeNotice))
  const stack = container.firstElementChild
  expect(stack?.classList.contains('fixed')).toBe(false)
  expect(stack?.classList.contains('shrink-0')).toBe(true)
  expect(stack?.classList.contains('overflow-y-auto')).toBe(true)
})
