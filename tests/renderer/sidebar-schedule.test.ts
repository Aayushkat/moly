// @vitest-environment jsdom
import { act, createElement } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { defaultState } from '../../src/main/store'
import { addProject } from '../../src/main/spaces'
import { Sidebar } from '../../src/renderer/src/components/Sidebar'
import { useMoly } from '../../src/renderer/src/store'
import { t } from '../../src/renderer/src/strings/t'
import { MAX_MISSES } from '../../src/shared/schedule-time'
import type { Schedule } from '../../src/shared/types'
import { render, mockMoly, stubResizeObserver, stubScrollIntoView } from '../fixtures/dom'
import { taskOf } from '../fixtures/session'

const initial = useMoly.getState()
beforeEach(() => {
  useMoly.setState(initial, true)
  vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] })
  vi.setSystemTime(new Date(2026, 11, 14, 8, 59))
  stubResizeObserver()
  stubScrollIntoView()
})
afterEach(() => vi.useRealTimers())

function setup(patch: Partial<Schedule> = {}): ReturnType<typeof render> {
  const state = defaultState()
  const project = addProject(state, '/one', state.spaces[0].id)
  state.tasks = ['a', 'b'].map((id) => taskOf(id, { projectId: project.id }))
  state.schedules = [
    {
      taskId: 'a',
      agent: 'claude',
      prompt: 'Check PRs',
      days: [1, 2],
      time: '09:00',
      pausedAt: null,
      resumedAt: null,
      runs: [],
      ...patch
    }
  ]
  mockMoly({ updateSettings: vi.fn(async () => {}) })
  useMoly.setState({ state, emptySpaceId: state.spaces[0].id })
  return render(createElement(Sidebar, { state }))
}

it('shows the next local run only on its worktree and refreshes after a minute', () => {
  const view = setup()
  const label = t('schedules.next', { when: 'Mon 09:00' })
  const badge = view.container.querySelector(`[aria-label="${label}"]`)
  expect(badge?.textContent).toBe('Mon 09:00')
  expect(badge?.querySelector('svg.lucide-calendar-clock')).not.toBeNull()
  expect(view.container.querySelector('[data-sidebar-id="b"]')?.textContent).not.toContain('09:00')
  expect(badge?.parentElement?.classList.contains('group-hover:hidden')).toBe(true)
  expect(badge?.parentElement?.classList.contains('group-focus-within:hidden')).toBe(true)
  expect(badge?.parentElement?.classList.contains('max-w-[45%]')).toBe(true)
  expect(badge?.classList.contains('min-w-0')).toBe(true)
  act(() => vi.advanceTimersByTime(60_000))
  expect(view.container.textContent).not.toContain('Mon 09:00')
  expect(view.container.textContent).toContain('Tue 09:00')
  view.unmount()
  expect(vi.getTimerCount()).toBe(0)
})

it('shows a distinct pause icon and gives the reason on the row hover target', () => {
  const { container } = setup({ pausedAt: new Date().toISOString() })
  const reason = t('schedules.pausedHint', { count: MAX_MISSES })
  const badge = container.querySelector(`[aria-label="${reason}"]`)
  expect(badge?.textContent).toBe(t('schedules.pausedWord'))
  expect(badge?.querySelector('svg.lucide-pause')).not.toBeNull()
  expect(container.querySelector('[data-sidebar-id="a"] .row-open')?.getAttribute('title')).toBe(
    reason
  )
  expect(container.textContent).not.toContain('09:00')
})

it('updates the label when schedule state changes and removes it with the schedule', () => {
  const view = setup()
  const state = useMoly.getState().state
  if (!state) throw new Error('Missing state')
  const updated = {
    ...state,
    schedules: state.schedules.map((schedule) => ({ ...schedule, time: '10:30' }))
  }
  view.rerender(createElement(Sidebar, { state: updated }))
  expect(view.container.textContent).toContain('Mon 10:30')
  const removed = { ...state, schedules: [] }
  view.rerender(createElement(Sidebar, { state: removed }))
  expect(view.container.textContent).not.toContain('10:30')
  expect(view.container.textContent).not.toContain('09:00')
})
