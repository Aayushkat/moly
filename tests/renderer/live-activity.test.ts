import { threadConverter } from '../../src/renderer/src/chat-thread'
// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { act, createElement } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { ChatItem } from '../../src/shared/types'
import { liveActivity } from '../../src/renderer/src/live-activity'
import { LiveActivity } from '../../src/renderer/src/components/LiveActivity'
import { ChatView } from '../../src/renderer/src/components/ChatView'
import { apply, useMoly } from '../../src/renderer/src/store'
import { defaultState } from '../../src/main/store'
import { sessionOf, taskOf } from '../fixtures/session'
import {
  button,
  click,
  render,
  reportIntersection,
  stubResizeObserver,
  mockMoly
} from '../fixtures/dom'

const start = '2026-11-14T12:00:00.000Z'
const session = sessionOf('s', { taskId: 'task', status: 'running' })
const user: ChatItem = { kind: 'user', id: 'u', turnId: 'turn', content: [] }
const tool: ChatItem = {
  kind: 'tool',
  id: 'tool',
  turnId: 'turn',
  title: 'Compute wave levels',
  status: 'in_progress',
  toolName: null,
  content: [],
  startedAt: start
}
const thought: ChatItem = {
  kind: 'thought',
  id: 'thought',
  turnId: 'turn',
  content: [{ type: 'text', text: 'First idea. Latest sentence.' }]
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(start)
  stubResizeObserver()
  mockMoly({
    getOptions: vi.fn().mockResolvedValue([]),
    getSessionIdentity: vi.fn().mockResolvedValue(null)
  })
  useMoly.setState(useMoly.getInitialState(), true)
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

it('pauses streaming messages offscreen and unobserves when streaming ends or chat unmounts', () => {
  const unobserve = vi.spyOn(IntersectionObserver.prototype, 'unobserve')
  const state = defaultState()
  state.tasks = [taskOf('task')]
  state.sessions = [session]
  useMoly.setState({
    chats: {
      s: [
        user,
        {
          kind: 'agent',
          id: 'reply',
          turnId: 'turn',
          content: [{ type: 'text', text: 'A response in progress' }]
        }
      ]
    }
  })
  const view = render(createElement(ChatView, { state, sessionId: 's' }))
  const message = view.container.querySelector('.streaming')
  if (!message) throw new Error('Missing streaming message')
  expect(message.hasAttribute('data-offscreen')).toBe(true)
  reportIntersection(message, true)
  expect(message.hasAttribute('data-offscreen')).toBe(false)
  reportIntersection(message, false)
  expect(message.hasAttribute('data-offscreen')).toBe(true)
  view.rerender(
    createElement(ChatView, {
      state: { ...state, sessions: [{ ...session, status: 'idle' }] },
      sessionId: 's'
    })
  )
  expect(unobserve).toHaveBeenCalledWith(message)
  expect(message.hasAttribute('data-offscreen')).toBe(false)
  view.rerender(createElement(ChatView, { state, sessionId: 's' }))
  expect(message.hasAttribute('data-offscreen')).toBe(true)
  unobserve.mockClear()
  view.unmount()
  expect(unobserve).toHaveBeenCalledWith(message)
})

it('names thinking, active tools, reply streaming, compacting and switching', () => {
  expect(liveActivity(session, [user], false)?.label).toBe('Claude is thinking…')
  expect(liveActivity({ ...session, agent: 'codex' }, [user], false)?.label).toBe(
    'Codex is thinking…'
  )
  expect(liveActivity(session, [user, tool], false)?.label).toBe('Running: Compute wave levels')
  expect(
    liveActivity(session, [user, { kind: 'agent', id: 'a', turnId: 'turn', content: [] }], false)
      ?.label
  ).toBe('Writing a reply…')
  expect(liveActivity(session, [{ ...user, origin: 'compact' }], false)?.label).toBe('Compacting…')
  expect(liveActivity(session, [user, tool], false, { switchingAccount: 'Work' })?.label).toBe(
    'Switching to Work…'
  )
})

it('returns to thinking after a tool finishes, without reviving previous thoughts or turns', () => {
  expect(
    liveActivity(session, [user, thought, { ...tool, status: 'completed' }], false)?.label
  ).toBe('Claude is thinking…')
  expect(
    liveActivity(
      session,
      [thought, { kind: 'turn-end', id: 'e', turnId: 'turn', stopReason: 'end_turn' }],
      false
    )
  ).toMatchObject({ label: 'Claude is thinking…' })
})

it('hides the line at end, stop, and permission, including switching', () => {
  for (const status of ['idle', 'stopped', 'error', 'queued'] as const)
    expect(liveActivity({ ...session, status }, [tool], false)).toBeNull()
  expect(liveActivity(session, [tool], true)).toBeNull()
  expect(liveActivity(session, [tool], true, { switchingAccount: 'Work' })).toBeNull()
})

const since = '2026-11-14T11:59:46.000Z'

it('ranks a provider retry above compacting, tools and thoughts, below switching and starting', () => {
  const retry = { kind: 'rate_limited', attempt: 2, maxAttempts: 10, since } as const
  expect(liveActivity(session, [user, thought, tool], false, { retry })).toMatchObject({
    label: 'Rate limited · retrying',
    startedAt: since,
    retry: { count: '(2/10)', title: 'Rate limited · retrying (2/10)' }
  })
  expect(liveActivity(session, [{ ...user, origin: 'compact' }], false, { retry })?.label).toBe(
    'Rate limited · retrying'
  )
  expect(liveActivity(session, [user], false, { retry, switchingAccount: 'Work' })?.label).toBe(
    'Switching to Work…'
  )
  expect(liveActivity(session, [user], false, { retry, startingSince: since })?.label).toBe(
    'Reconnecting…'
  )
  expect(liveActivity(session, [user, tool], true, { retry })).toBeNull()
  expect(liveActivity(session, [user, tool], false, {})?.label).toBe('Running: Compute wave levels')
})

it('words each retry kind, with or without an attempt count', () => {
  expect(liveActivity(session, [user], false, { retry: { kind: 'busy', since } })).toMatchObject({
    label: 'Server busy · retrying',
    retry: { count: undefined, title: 'Server busy · retrying' }
  })
  expect(
    liveActivity({ ...session, agent: 'codex' }, [user], false, {
      retry: { kind: 'reconnecting', attempt: 3, maxAttempts: 5, since }
    })
  ).toMatchObject({ label: 'Connection to Codex lost · retrying', retry: { count: '(3/5)' } })
})

it('shows the warning triangle, the count outside the truncated label and the time waited since the first retry', () => {
  const activity = liveActivity(session, [user], false, {
    retry: { kind: 'rate_limited', attempt: 2, maxAttempts: 10, since }
  })
  const view = render(createElement(LiveActivity, { activity, startedAt: activity?.startedAt }))
  const line = view.container.querySelector('[data-live-activity]')
  expect(line?.querySelector('.glyph-spin')).toBeNull()
  expect(line?.querySelector('svg')?.getAttribute('aria-label')).toBe('Warning')
  expect(line?.querySelector('.truncate')?.textContent).toBe('Rate limited · retrying')
  expect(line?.textContent).toBe('Rate limited · retrying(2/10)waited 14s')
  expect(line?.getAttribute('title')).toBe('Rate limited · retrying (2/10)')
  act(() => vi.advanceTimersByTime(65000))
  expect(line?.textContent).toContain('waited 1m 19s')
  view.rerender(
    createElement(LiveActivity, {
      activity: liveActivity(session, [user], false),
      startedAt: start
    })
  )
  expect(view.container.textContent).toContain('Claude is thinking…')
  expect(view.container.textContent).not.toContain('waited')
  view.rerender(createElement(LiveActivity, { activity: null }))
  expect(vi.getTimerCount()).toBe(0)
  view.unmount()
})

it('shows an animated mark and elapsed turn time, preserves it across activity changes and cleans its timer', () => {
  const activity = liveActivity(session, [user], false)
  const view = render(createElement(LiveActivity, { activity, startedAt: start }))
  expect(view.container.querySelector('.glyph-spin')).not.toBeNull()
  act(() => vi.advanceTimersByTime(65000))
  expect(view.container.textContent).toContain('1m 05s')
  view.rerender(
    createElement(LiveActivity, {
      activity: liveActivity(session, [tool], false),
      startedAt: start
    })
  )
  expect(view.container.textContent).toContain('1m 05s')
  view.rerender(createElement(LiveActivity, { activity: null, startedAt: start }))
  expect(view.container.textContent).toBe('')
  expect(vi.getTimerCount()).toBe(0)
  view.unmount()
})

it('places one line at the chat bottom, shows the latest thought once, then its Markdown when opened', async () => {
  const state = defaultState()
  state.tasks = [taskOf('task')]
  state.sessions = [session]
  useMoly.setState({ chats: { s: [user, thought] } })
  const view = render(createElement(ChatView, { state, sessionId: 's' }))
  const line = view.container.querySelector('[data-live-activity]')
  expect(line?.parentElement?.lastElementChild).toBe(line)
  expect(view.container.textContent?.match(/Latest sentence\./g)).toHaveLength(1)
  expect(button(view.container, 'Latest sentence.').className).toContain('truncate')
  await click(button(view.container, 'Latest sentence.'))
  expect(view.container.querySelector('.chat-markdown')?.textContent).toBe(
    'First idea. Latest sentence.'
  )
  await act(async () => useMoly.setState({ chats: { s: [user, thought, tool] } }))
  expect(view.container.textContent?.match(/Compute wave levels/g)).toHaveLength(1)
  await act(async () =>
    useMoly.setState({ chats: { s: [user, thought, { ...tool, status: 'completed' }] } })
  )
  expect(view.container.querySelector('[data-live-activity]')?.textContent).toContain(
    'Claude is thinking…'
  )
  view.rerender(
    createElement(ChatView, {
      state: { ...state, sessions: [{ ...session, status: 'idle' }] },
      sessionId: 's'
    })
  )
  expect(view.container.querySelector('[data-live-activity]')).toBeNull()
})

it('keeps the reply once and hides the live line behind a permission request', () => {
  const state = defaultState()
  state.tasks = [taskOf('task')]
  state.sessions = [session]
  useMoly.setState({
    chats: {
      s: [
        user,
        {
          kind: 'agent',
          id: 'a',
          turnId: 'turn',
          content: [{ type: 'text', text: 'The answer streams here.' }]
        }
      ]
    }
  })
  const view = render(createElement(ChatView, { state, sessionId: 's' }))
  expect(view.container.textContent?.match(/The answer streams here\./g)).toHaveLength(1)
  expect(view.container.querySelector('[data-live-activity]')?.textContent).toContain(
    'Writing a reply…'
  )
  act(() =>
    useMoly.setState({
      requests: [
        {
          type: 'permission-request',
          askedAt: '2026-01-01T00:00:00.000Z',
          sessionId: 's',
          acpSessionId: 'acp',
          requestId: 'p',
          toolKind: null,
          title: 'pwd',
          toolCall: { toolCallId: 'permission', title: 'pwd', kind: 'execute' },
          options: [{ optionId: 'allow', name: 'Allow', kind: 'allow_once' }]
        }
      ]
    })
  )
  expect(view.container.querySelector('[data-live-activity]')).toBeNull()
  expect(view.container.textContent).toContain('wants to run a command')
})

it('uses the original turn start when reopening the chat and resets for a new turn', () => {
  vi.setSystemTime('2026-11-14T12:02:00.000Z')
  const activity = liveActivity(session, [user], false)
  const view = render(createElement(LiveActivity, { activity, startedAt: start }))
  expect(view.container.textContent).toContain('2m 00s')
  const line = view.container.firstElementChild
  view.rerender(createElement(LiveActivity, { activity, startedAt: '2026-11-14T12:02:00.000Z' }))
  expect(view.container.textContent).toContain('0s')
  expect(view.container.firstElementChild).toBe(line)
})

it('suppresses activity for removing and superseded sessions', () => {
  expect(liveActivity({ ...session, removing: true }, [tool], false)).toBeNull()
  expect(liveActivity({ ...session, supersededBy: 'next' }, [tool], false)).toBeNull()
})
it('refreshes the clock immediately on activation and announces thoughts', () => {
  const view = render(createElement(LiveActivity, { activity: null, startedAt: start }))
  act(() => vi.advanceTimersByTime(65000))
  view.rerender(
    createElement(LiveActivity, {
      activity: liveActivity(session, [thought], false),
      startedAt: start
    })
  )
  expect(view.container.querySelector('[role="status"]')?.textContent).toContain('Latest sentence.')
  expect(view.container.textContent).toContain('1m 05s')
})
it('shows only the live compact progress label', () => {
  const state = defaultState()
  state.tasks = [taskOf('task')]
  state.sessions = [session]
  useMoly.setState({ chats: { s: [{ ...user, origin: 'compact', process: 'handover' }] } })
  const view = render(createElement(ChatView, { state, sessionId: 's' }))
  expect(view.container.textContent).toContain('Compacting…')
  expect(view.container.textContent).not.toContain('writing the handover')
})

it('preserves completed message identity when a parallel tool is hidden in the middle', () => {
  const convert = threadConverter()
  const older: ChatItem = { kind: 'agent', id: 'older', turnId: 'older', content: [] }
  const items = [older, user, tool, { ...tool, id: 'parallel' }]
  const before = convert(items)
  const after = convert(items, tool.id)
  expect(after[0]).toBe(before[0])
  expect(after).toEqual(threadConverter()(items, tool.id))
  expect(convert(items)[0]).toBe(before[0])
})
it('shows startup in the live line', () => {
  expect(liveActivity(session, [], false, { startingSince: start })?.label).toBe(
    'Claude is starting…'
  )
})

it('an existing session reconnects, even before its chat is on screen; a new one is starting', () => {
  const existing = { ...session, acpSessionId: 'acp' }
  expect(liveActivity(existing, [], false, { startingSince: start })?.label).toBe('Reconnecting…')
  expect(liveActivity(session, [], false, { startingSince: start })?.label).toBe(
    'Claude is starting…'
  )
})

it('the start timer counts from this start, not from the last turn', () => {
  const state = defaultState()
  state.tasks = [taskOf('task')]
  state.sessions = [
    { ...session, status: 'idle', acpSessionId: 'acp', lastActiveAt: '2026-11-14T11:37:43.000Z' }
  ]
  useMoly.setState({ liveActivities: { s: { startingSince: start } } })
  const view = render(createElement(ChatView, { state, sessionId: 's' }))
  act(() => vi.advanceTimersByTime(3000))
  const line = view.container.querySelector('[data-live-activity]')?.textContent
  expect(line).toContain('Reconnecting…3s')
  expect(line).not.toContain('22m')
})

it('segments only changed thought text', () => {
  const segment = vi.spyOn(Intl.Segmenter.prototype, 'segment')
  const next: ChatItem = {
    ...thought,
    content: [{ type: 'text', text: 'A new idea. Check the result.' }]
  }
  liveActivity(session, [next], false)
  liveActivity(session, [next], false)
  expect(segment).toHaveBeenCalledTimes(1)
  segment.mockRestore()
})

it('resets switching elapsed time without replacing the live line', () => {
  const state = defaultState()
  state.tasks = [taskOf('task')]
  state.sessions = [session]
  useMoly.setState({ liveActivities: { s: { turnStartedAt: start } } })
  const view = render(createElement(ChatView, { state, sessionId: 's' }))
  const line = view.container.querySelector('[data-live-activity]')
  act(() => vi.advanceTimersByTime(65000))
  expect(line?.textContent).toContain('1m 05s')
  act(() =>
    useMoly.setState({
      liveActivities: { s: { switchingAccount: 'Work', turnStartedAt: new Date().toISOString() } }
    })
  )
  expect(view.container.querySelector('[data-live-activity]')).toBe(line)
  expect(line?.textContent).toContain('Switching to Work…0s')
})

it('shows quiet reconnecting above an enabled composer with the saved chat visible', () => {
  const state = defaultState()
  state.tasks = [taskOf('task')]
  state.sessions = [{ ...session, status: 'idle' }]
  useMoly.setState({
    chats: { s: [{ ...user, content: [{ type: 'text', text: 'Saved message' }] }] },
    liveActivities: { s: { startingSince: start } }
  })
  const view = render(createElement(ChatView, { state, sessionId: 's' }))
  expect(view.container.textContent).toContain('Saved message')
  expect(view.container.querySelector('[role="status"]')?.textContent).toContain('Reconnecting…')
  expect(view.container.querySelector('[data-live-activity]')).not.toBeNull()
  const composer = view.container.querySelector('textarea')
  expect(composer).not.toBeNull()
  expect(composer?.disabled).toBe(false)
  expect(liveActivity(session, [user], false, { startingSince: start })?.label).toBe(
    'Reconnecting…'
  )
})

it('a compacted successor with an empty chat reconnects quietly, and a failed start replaces the line with its error', () => {
  mockMoly({
    getOptions: vi.fn().mockResolvedValue([]),
    getSessionIdentity: vi.fn().mockResolvedValue(null),
    readHandover: vi.fn().mockResolvedValue('Handover notes')
  })
  const state = defaultState()
  state.tasks = [taskOf('task')]
  const successor = {
    ...session,
    status: 'idle' as const,
    acpSessionId: 'acp',
    handoverFile: '/tmp/handover.md'
  }
  state.sessions = [successor]
  apply({ type: 'session-activity', sessionId: 's', activity: { startingSince: start } })
  const view = render(createElement(ChatView, { state, sessionId: 's' }))
  expect(view.container.textContent).toContain('Worktree handover')
  expect(view.container.querySelector('[data-live-activity]')?.textContent).toContain(
    'Reconnecting…'
  )
  expect(view.container.textContent).not.toContain('Claude is starting…')

  act(() => {
    apply({ type: 'session-activity', sessionId: 's', activity: {} })
    apply({
      type: 'session-status',
      sessionId: 's',
      status: 'error',
      error: 'The agent exited with code 1'
    })
  })
  const failed = { ...state, sessions: [{ ...successor, status: 'error' as const }] }
  view.rerender(createElement(ChatView, { state: failed, sessionId: 's' }))
  expect(view.container.querySelector('[data-live-activity]')).toBeNull()
  expect(view.container.textContent).toContain('Session stopped')
  expect(view.container.textContent).toContain('The agent exited with code 1')
})

it('shows switching before reconnecting when both are active', () => {
  const state = defaultState()
  state.tasks = [taskOf('task')]
  state.sessions = [{ ...session, status: 'idle' }]
  useMoly.setState({
    chats: { s: [user] },
    liveActivities: { s: { startingSince: start, switchingAccount: 'Work' } }
  })
  const view = render(createElement(ChatView, { state, sessionId: 's' }))
  expect(view.container.querySelector('[data-live-activity]')?.textContent).toContain(
    'Switching to Work…'
  )
  expect(view.container.textContent).not.toContain('Reconnecting…')
})

it('pulses tool and folded thought text while working and stops when expanded or finished', async () => {
  const view = render(
    createElement(LiveActivity, { activity: liveActivity(session, [tool], false) })
  )
  expect(view.container.querySelector('.live-activity-text')?.textContent).toBe(
    'Running: Compute wave levels'
  )
  view.rerender(createElement(LiveActivity, { activity: liveActivity(session, [thought], false) }))
  const toggle = button(view.container, 'Latest sentence.')
  expect(toggle.classList.contains('live-activity-text')).toBe(true)
  expect(toggle.classList.contains('truncate')).toBe(true)
  await click(toggle)
  expect(toggle.classList.contains('live-activity-text')).toBe(false)
  expect(toggle.classList.contains('truncate')).toBe(true)
  expect(view.container.querySelector('.chat-markdown')?.textContent).toBe(
    'First idea. Latest sentence.'
  )
  view.rerender(
    createElement(LiveActivity, {
      activity: liveActivity({ ...session, status: 'idle' }, [thought], false)
    })
  )
  expect(view.container.querySelector('.live-activity-text')).toBeNull()
  expect(view.container.querySelector('[role="status"]')).toBeNull()
  expect(vi.getTimerCount()).toBe(0)
})

it('uses theme text with an opacity-only pulse and stops animations for reduced motion', () => {
  const css = readFileSync('src/renderer/src/main.css', 'utf8')
  const text = css.match(/\.live-activity-text\s*{([^}]+)}/)?.[1]
  expect(text).toContain('color: var(--fg-2)')
  expect(text).toContain('animation: activity-pulse 2s ease-in-out infinite')
  expect(text).not.toMatch(/background|transparent/)
  expect(css).not.toContain('activity-sheen')
  const pulse = css.match(/@keyframes activity-pulse\s*{([\s\S]*?)(?=\n})/)?.[1]
  expect(pulse).toBeDefined()
  expect(pulse?.match(/[\w-]+\s*:[^;]+;/g)).toEqual(['opacity: 1;', 'opacity: 0.55;'])
  expect(css.match(/\.agent-logo\s*{([^}]+)}/)?.[1]).toContain('background: currentColor')
  expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\)[\s\S]*?animation: none !important/)
})

it('names a long wait using current session names without a Running prefix', () => {
  const waiting = { ...tool, toolName: 'mcp__molylab__wait_for_session', input: { id: 'target' } }
  const names = {
    sessions: [{ id: 'target', taskId: 'task', name: 'Orchestrator' }],
    tasks: [{ id: 'task', title: 'molylab' }]
  }
  expect(liveActivity(session, [user, waiting], false, {}, names)).toMatchObject({
    label: 'Waiting for Orchestrator · molylab',
    startedAt: start,
    itemId: tool.id
  })
  names.sessions[0].name = 'Renamed'
  expect(liveActivity(session, [user, waiting], false, {}, names)?.label).toBe(
    'Waiting for Renamed · molylab'
  )
})

it('falls back to the thinking label while a thought has no headline yet', () => {
  const item: ChatItem = { ...thought, content: [{ type: 'text', text: '**Reading the uplo' }] }
  expect(liveActivity(session, [item], false)?.label).toBe('Claude is thinking…')
})
