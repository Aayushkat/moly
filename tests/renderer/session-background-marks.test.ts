// @vitest-environment jsdom
import { act, createElement } from 'react'
import { beforeEach, expect, it } from 'vitest'
import { defaultState } from '../../src/main/store'
import { addProject } from '../../src/main/spaces'
import type { BackgroundItem, PermissionRequest } from '../../src/shared/types'
import { frontendStatus } from '../../src/renderer/src/frontend-status'
import { t } from '../../src/renderer/src/strings/t'
import { Sidebar } from '../../src/renderer/src/components/Sidebar'
import { Board } from '../../src/renderer/src/components/Board'
import { CommandPalette } from '../../src/renderer/src/components/CommandPalette'
import { apply, useMoly } from '../../src/renderer/src/store'
import { boardModel } from '../../src/renderer/src/board-model'
import { boardContent } from '../../src/renderer/src/board-menu'
import { sessionBackgroundRunning } from '../../src/renderer/src/background-count'
import { render, flush, mockMoly, stubResizeObserver, stubScrollIntoView } from '../fixtures/dom'
import { sessionOf, taskOf } from '../fixtures/session'

const initial = useMoly.getState()
const task: BackgroundItem = {
  id: 'shell',
  kind: 'task',
  name: 'Build',
  taskType: 'shell',
  state: 'running',
  canStop: true,
  startedAt: null,
  usage: null,
  context: null
}
beforeEach(() => {
  useMoly.setState(initial, true)
  mockMoly({})
  stubResizeObserver()
  stubScrollIntoView()
})

function setup(): ReturnType<typeof defaultState> {
  const state = defaultState()
  const project = addProject(state, '/repo', state.spaces[0].id)
  state.tasks = [taskOf('task', { projectId: project.id })]
  state.sessions = [sessionOf('parent', { taskId: 'task', name: 'Parent', unread: true })]
  useMoly.setState({ state, emptySpaceId: state.spaces[0].id })
  return state
}

it.each([
  ['Sidebar', Sidebar],
  ['Board', Board],
  ['palette', CommandPalette]
] as const)(
  '%s spins and explains background work until the last task ends',
  async (_, Component) => {
    const state = setup()
    const { container } = render(createElement(Component, { state }))
    await act(async () => apply({ type: 'background', sessionId: 'parent', items: [task] }))
    expect(container.querySelector('svg.glyph-spin title')?.textContent).toBe(
      '1 background task running'
    )
    act(() => apply({ type: 'background', sessionId: 'parent', items: [] }))
    expect(container.querySelector('svg.glyph-spin')).toBeNull()
    expect(container.querySelector('svg[aria-label="Done"]')).not.toBeNull()
  }
)

it('space tabs mark background work and clear it when it ends', () => {
  const state = setup()
  const { container } = render(createElement(Sidebar, { state }))
  act(() => apply({ type: 'background', sessionId: 'parent', items: [task] }))
  expect(container.querySelector('.space-tab .space-attention.is-running')).not.toBeNull()
  act(() => apply({ type: 'background', sessionId: 'parent', items: [] }))
  expect(container.querySelector('.space-tab .space-attention.is-running')).toBeNull()
})

it('counts shell tasks, built-in helpers and spawned sessions by the strip rule', () => {
  const state = setup()
  state.sessions.push(sessionOf('child', { spawnedBySessionId: 'parent', status: 'running' }))
  const background = { parent: [{ ...task }, { ...task, id: 'helper', kind: 'helper' as const }] }
  expect(sessionBackgroundRunning('parent', state.sessions, background, [])).toBe(3)
  const request: PermissionRequest = {
    type: 'permission-request',
    askedAt: '2026-01-01T00:00:00.000Z',
    sessionId: 'parent',
    requestId: 'request',
    acpSessionId: 'acp',
    toolKind: null,
    title: 'Allow helper',
    options: [],
    helper: { id: 'helper', name: 'Helper' }
  }
  expect(sessionBackgroundRunning('parent', state.sessions, background, [request])).toBe(2)
  expect(
    sessionBackgroundRunning('parent', state.sessions, background, [
      { ...request, sessionId: 'child', helper: undefined }
    ])
  ).toBe(2)
  state.sessions[1].status = 'idle'
  background.parent.shift()
  expect(sessionBackgroundRunning('parent', state.sessions, background, [])).toBe(1)
  background.parent = []
  expect(sessionBackgroundRunning('parent', state.sessions, background, [])).toBe(0)
})

it('keeps a session with background work on the active Board', () => {
  const state = setup()
  const model = boardModel(state, {
    requests: [],
    quickReplies: {},
    lastLine: {},
    background: { parent: [task] },
    orchestrators: {}
  })
  expect(model.lanes[0].cards[0].backgroundRunning).toBe(1)
  state.sessions[0].unread = false
  expect(
    boardContent(
      boardModel(state, {
        requests: [],
        quickReplies: {},
        lastLine: {},
        background: { parent: [task] },
        orchestrators: {}
      }),
      null
    ).idle
  ).toEqual([])
})

it.each(['waiting', 'error', 'paused'] as const)(
  'space tabs keep %s above background work',
  (priority) => {
    const state = setup()
    const session = state.sessions[0]
    if (priority === 'waiting')
      session.operatorWait = { reason: 'Review needed', count: 1, signalled: true }
    if (priority === 'error') session.status = 'error'
    if (priority === 'paused') session.pausedUntil = '2099-01-01T00:00:00Z'
    useMoly.setState({ background: { parent: [task] } })
    const { container } = render(createElement(Sidebar, { state }))
    expect(container.querySelector('.glyph-spin')).toBeNull()
    expect(container.querySelector('.space-tab .space-attention.is-running')).toBeNull()
    const dot = container.querySelector('.space-tab .space-attention')
    if (priority === 'paused') expect(dot).toBeNull()
    else expect(dot).not.toBeNull()
  }
)

it.each([
  { name: 'Sidebar', Component: Sidebar, source: 'spawned' },
  { name: 'Sidebar', Component: Sidebar, source: 'built-in' },
  { name: 'Board', Component: Board, source: 'spawned' },
  { name: 'Board', Component: Board, source: 'built-in' }
] as const)(
  '$name marks an idle parent while a $source helper runs',
  async ({ Component, source }) => {
    const state = setup()
    state.sessions[0].unread = false
    if (source === 'spawned') {
      state.sessions.push(
        sessionOf('child', {
          taskId: 'task',
          name: 'Child',
          spawnedBySessionId: 'parent',
          status: 'running'
        })
      )
    }
    const { container } = render(createElement(Component, { state }))
    if (source === 'built-in') {
      await act(async () =>
        apply({
          type: 'background',
          sessionId: 'parent',
          items: [{ ...task, id: 'helper', kind: 'helper' }]
        })
      )
    }
    const parent = Array.from(container.querySelectorAll('span'))
      .find((element) => element.textContent === 'Parent')
      ?.closest('li')
    expect(parent?.querySelector('svg.glyph-spin title')?.textContent).toBe(
      '1 background task running'
    )
  }
)

it.each([
  ['Sidebar', Sidebar],
  ['Board', Board]
] as const)('%s explains connection waiting', async (_, Component) => {
  const state = setup()
  state.sessions[0].status = 'queued'
  state.sessions[0].waitingForConnection = true
  const { container } = render(createElement(Component, { state }))
  await flush()
  if (Component === Sidebar) {
    expect(
      [...container.querySelectorAll('[title]')].some((element) =>
        element.getAttribute('title')?.includes(t('chat.waitingForConnection'))
      )
    ).toBe(true)
  } else expect(container.textContent).toContain(t('chat.waitingForConnection'))
  expect(container.querySelector('svg[aria-label="Queued"]')).not.toBeNull()
})

it('explains connection waiting in frontend status', () => {
  const state = setup()
  expect(
    frontendStatus(state, { ...state.sessions[0], status: 'queued', waitingForConnection: true })
  ).toEqual({ glyph: 'queued', parts: [t('chat.waitingForConnection')] })
})
