// @vitest-environment jsdom
import { conversationRows, paletteSessionLabel } from '../../src/renderer/src/board-model'
import { act, createElement } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { CommandPalette } from '../../src/renderer/src/components/CommandPalette'
import { useMoly } from '../../src/renderer/src/store'
import { defaultState } from '../../src/main/store'
import type { AppState, ConversationResult } from '../../src/shared/types'
import { t } from '../../src/renderer/src/strings/t'
import { sessionOf, taskOf } from '../fixtures/session'
import { change, mockMoly, render, stubScrollIntoView } from '../fixtures/dom'

beforeEach(() => {
  vi.useFakeTimers()
  useMoly.setState(useMoly.getInitialState(), true)
  stubScrollIntoView()
})
afterEach(() => vi.useRealTimers())

function setup(
  searchConversations: (space: string, query: string) => Promise<ConversationResult[]>
): ReturnType<typeof render> & { input: HTMLInputElement; state: AppState } {
  const state = defaultState()
  state.projects = [
    {
      id: 'project',
      spaceId: state.spaces[0].id,
      name: 'Repo',
      slug: 'repo',
      repoPath: '/repo',
      secrets: [],
      overrides: {}
    }
  ]
  state.tasks = [taskOf('task')]
  state.sessions = [sessionOf('session', { taskId: 'task', name: 'Release discussion' })]
  mockMoly({ searchConversations, openSession: async () => {} })
  useMoly.setState({ state, paletteOpen: true })
  const view = render(createElement(CommandPalette, { state }))
  const input = view.container.querySelector('input')
  if (!input) throw new Error('Missing palette input')
  return { ...view, input, state }
}

const matches: ConversationResult[] = [
  {
    sessionId: 'session',
    itemId: 'message',
    segments: [
      { text: '<img src=x onerror=alert(1)> ', match: false },
      { text: 'needle', match: true }
    ]
  }
]

it('debounces, renders text with bold matches under sessions, and opens it with arrow keys and Enter', async () => {
  const search = vi.fn(async () => matches)
  const { container, input, state } = setup(search)
  await change(input, 'n')
  await act(() => vi.advanceTimersByTimeAsync(250))
  expect(search).not.toHaveBeenCalled()
  await change(input, 'ne')
  await act(() => vi.advanceTimersByTimeAsync(100))
  await change(input, 'needle')
  await act(() => vi.advanceTimersByTimeAsync(199))
  expect(search).not.toHaveBeenCalled()
  await act(() => vi.advanceTimersByTimeAsync(1))
  expect(search).toHaveBeenCalledExactlyOnceWith(state.spaces[0].id, 'needle')
  expect(container.textContent).toContain('In conversations')
  expect(container.textContent).toContain('Release discussion')
  expect(container.querySelector('strong')?.textContent).toBe('needle')
  expect(container.querySelector('img')).toBeNull()
  expect(container.textContent).toContain('<img src=x onerror=alert(1)>')
  act(() => input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true })))
  act(() => input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })))
  expect(useMoly.getState().selectedSessionId).toBe('session')
  expect(useMoly.getState().paletteOpen).toBe(false)
  expect(useMoly.getState().pendingReveal).toEqual({
    sessionId: 'session',
    itemId: 'message',
    query: 'needle',
    loaded: false
  })
})

it('ignores old responses and removes results immediately for actions and another space', async () => {
  const pending: Array<(results: ConversationResult[]) => void> = []
  const search = vi.fn(() => new Promise<ConversationResult[]>((resolve) => pending.push(resolve)))
  const { container, input, state } = setup(search)
  await change(input, 'older')
  await act(() => vi.advanceTimersByTimeAsync(200))
  await change(input, 'newer')
  await act(() => vi.advanceTimersByTimeAsync(200))
  await act(async () => pending[1](matches))
  await act(async () => pending[0]([]))
  expect(container.querySelector('strong')?.textContent).toBe('needle')
  await change(input, '> settings')
  expect(container.textContent).not.toContain('In conversations')
  await act(() => vi.advanceTimersByTimeAsync(200))
  expect(search).toHaveBeenCalledTimes(2)
  await change(input, 'newer')
  await act(() => vi.advanceTimersByTimeAsync(200))
  state.spaces.push({ ...state.spaces[0], id: 'other', name: 'Other' })
  act(() => useMoly.setState({ selectedSpaceId: 'other' }))
  expect(container.textContent).not.toContain('In conversations')
  await act(async () => pending[2](matches))
  expect(container.textContent).not.toContain('In conversations')
  await act(() => vi.advanceTimersByTimeAsync(200))
  expect(search).toHaveBeenLastCalledWith('other', 'newer')
})

it('reports search failures', async () => {
  const { container, input } = setup(async () => {
    throw new Error('Search unavailable')
  })
  await change(input, 'needle')
  await act(() => vi.advanceTimersByTimeAsync(200))
  expect(container.querySelector('[role="alert"]')?.textContent).toBe('Search unavailable')
  expect(container.textContent).not.toContain('No matches')
})

it('builds conversation rows with shared session labels and excludes missing or superseded sessions', () => {
  const state = defaultState()
  state.tasks = [taskOf('task', { title: 'Deploy' })]
  const session = sessionOf('session', { taskId: 'task', name: '', archivedAt: '2026-01-01' })
  state.sessions = [session]
  const rows = conversationRows(state, matches)
  expect(rows[0]?.label).toBe(paletteSessionLabel(state, session))
  expect(rows[0]?.label).toContain('Archived')
  expect(rows[0]?.heading).toBe(`${t('palette.untitled')} · Claude · Deploy`)
  expect(rows[0]?.session).toBe(session)
  session.name = 'Named session'
  expect(conversationRows(state, matches)[0]?.label).toBe(
    `Named session · Claude · Deploy · ${t('palette.archived')}`
  )
  session.supersededBy = 'replacement'
  expect(conversationRows(state, matches)).toEqual([])
  state.sessions = []
  expect(conversationRows(state, matches)).toEqual([])
})
