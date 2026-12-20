// @vitest-environment jsdom
import { act, createElement } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { Sidebar } from '../../src/renderer/src/components/Sidebar'
import { defaultState } from '../../src/main/store'
import { useMoly } from '../../src/renderer/src/store'
import { COPY_FEEDBACK_MS } from '../../src/renderer/src/hooks'
import { t } from '../../src/renderer/src/strings/t'
import { IDENTITY } from '../fixtures/identity'
import { taskOf } from '../fixtures/session'
import {
  button,
  click,
  mockMoly,
  render,
  stubResizeObserver,
  stubScrollIntoView
} from '../fixtures/dom'

const task = taskOf('task', {
  branch: 'moly/polish-onboarding-flow',
  worktreePath: `${IDENTITY.macHome}/worktrees/polish-onboarding-flow`
})
const writeText = vi.fn<(value: string) => Promise<void>>(async () => {})
const initial = useMoly.getState()
beforeEach(() => {
  useMoly.setState(initial, true)
  stubResizeObserver()
  stubScrollIntoView()
  writeText.mockReset()
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } })
  mockMoly({})
})
afterEach(() => vi.useRealTimers())

async function open(context = false): Promise<ReturnType<typeof render>> {
  const state = defaultState()
  state.projects = [
    {
      id: task.projectId,
      spaceId: state.spaces[0].id,
      name: 'Repo',
      slug: 'repo',
      repoPath: '/repo',
      secrets: [],
      overrides: {}
    }
  ]
  state.tasks = [task]
  useMoly.setState({ state, emptySpaceId: state.spaces[0].id })
  const view = render(createElement(Sidebar, { state }))
  if (context) {
    await act(async () => {
      button(view.container, task.title).dispatchEvent(
        new MouseEvent('contextmenu', { bubbles: true, cancelable: true })
      )
    })
  } else {
    await click(button(view.container, t('sidebar.taskMenu', { task: task.title })))
  }
  return view
}

it.each([false, true])(
  'offers both copy actions beside Delete worktree (right click: %s)',
  async (context) => {
    const { container } = await open(context)
    for (const label of [
      t('sidebar.copyBranch'),
      t('sidebar.copyFolderPath'),
      t('schedules.menu'),
      t('delete.taskMenu')
    ])
      expect(button(container, label).getAttribute('role')).toBe('menuitem')
    expect(container.querySelectorAll('[role=menuitem]')).toHaveLength(4)
    const trigger = button(container, t('sidebar.taskMenu', { task: task.title }))
    expect(trigger.parentElement?.classList.contains('z-10!')).toBe(true)
    expect(useMoly.getState().selectedSessionId).toBeNull()
  }
)

it.each(['branch', 'folder'] as const)(
  '%s row can receive focus and copies the full value with brief feedback',
  async (kind) => {
    vi.useFakeTimers()
    const { container, unmount } = await open()
    const value = kind === 'branch' ? task.branch : task.worktreePath
    const label = kind === 'branch' ? t('sidebar.copyBranch') : t('sidebar.copyFolderPath')
    const row = button(container, label)
    row.focus()
    expect(document.activeElement).toBe(row)
    await click(row)
    expect(writeText).toHaveBeenCalledExactlyOnceWith(value)
    expect(row.querySelector('[role=status]')?.textContent).toBe(t('header.copied'))
    expect(
      button(container, t('sidebar.taskMenu', { task: task.title })).getAttribute('aria-expanded')
    ).toBe('true')
    await act(async () => vi.advanceTimersByTime(COPY_FEEDBACK_MS))
    expect(row.querySelector('[role=status]')).toBeNull()
    await click(row)
    unmount()
    expect(vi.getTimerCount()).toBe(0)
  }
)

it('shows a copy failure and allows retrying', async () => {
  writeText.mockRejectedValueOnce(new Error('denied'))
  const { container } = await open()
  const row = button(container, t('sidebar.copyBranch'))
  await click(row)
  expect(row.querySelector('[role=alert]')?.textContent).toBe(t('header.copyFailed'))
  expect(row.querySelector('[role=status]')).toBeNull()
  await click(row)
  expect(row.querySelector('[role=alert]')).toBeNull()
  expect(row.querySelector('[role=status]')?.textContent).toBe(t('header.copied'))
})
