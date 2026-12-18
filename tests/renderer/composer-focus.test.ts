// @vitest-environment jsdom
import { act, createElement } from 'react'
import { beforeEach, expect, it, vi } from 'vitest'
import { defaultState } from '../../src/main/store'
import { ChatView } from '../../src/renderer/src/components/ChatView'
import {
  apply,
  changeChatTextSize,
  select,
  selectCreated,
  submitPrompt,
  useMoly
} from '../../src/renderer/src/store'
import {
  button,
  click,
  get,
  mockMoly,
  render,
  stubResizeObserver,
  stubScrollIntoView
} from '../fixtures/dom'
import type { PermissionRequest } from '../../src/shared/types'
import { sessionOf, taskOf } from '../fixtures/session'

const shownRequest: PermissionRequest = {
  type: 'permission-request',
  askedAt: '2026-01-01T00:00:00.000Z',
  toolKind: 'execute',
  requestId: 'r',
  sessionId: 's',
  title: 'Run pwd',
  acpSessionId: '',
  helper: { id: '', name: 'Scout' },
  toolCall: {
    toolCallId: 'call',
    kind: 'execute',
    locations: [{ path: '/repo/a.ts', line: 3 }],
    rawInput: { command: 'pwd' }
  },
  options: [{ optionId: 'yes', name: 'Allow', kind: 'allow_once' }]
}

beforeEach(() => {
  stubResizeObserver()
  stubScrollIntoView()
  mockMoly({
    openSession: async () => {},
    getOptions: async () => [],
    getSessionIdentity: async () => null
  })
  const state = defaultState()
  state.tasks = [taskOf('task')]
  state.sessions = [
    sessionOf('a', { taskId: 'task' }),
    sessionOf('b', { taskId: 'task' }),
    sessionOf('history', { taskId: 'task', supersededBy: 'b' })
  ]
  useMoly.setState({ ...useMoly.getInitialState(), state }, true)
})

function SelectedChat(): React.JSX.Element | null {
  const state = useMoly((store) => store.state)
  const sessionId = useMoly((store) => store.selectedSessionId)
  return state && sessionId ? createElement(ChatView, { key: sessionId, state, sessionId }) : null
}

it('focuses the composer on session selection and notification opens', () => {
  const view = render(createElement(SelectedChat))
  for (const open of [
    () => select('a'),
    () => select('b'),
    () => apply({ type: 'focus-session', sessionId: 'a' }),
    () => selectCreated('b')
  ]) {
    act(open)
    expect(document.activeElement).toBe(get(view.container, 'textarea'))
  }
})

it('places the cursor at the end of the restored unsent draft', () => {
  const draft = 'First line\nUnsent draft'
  useMoly.setState({ drafts: { b: draft } })
  const view = render(createElement(SelectedChat))
  act(() => select('a'))
  act(() => select('b'))
  const input = get(view.container, 'textarea')
  expect(document.activeElement).toBe(input)
  expect(input.value).toBe(draft)
  expect([input.selectionStart, input.selectionEnd]).toEqual([draft.length, draft.length])
})

it('takes no focus when opening read-only history after Smart compact', () => {
  const opener = render(createElement('button', null, 'Open history'))
  const button = get(opener.container, 'button')
  button.focus()
  const view = render(createElement(SelectedChat))
  act(() => select('history'))
  expect(view.container.querySelector('textarea')).toBeNull()
  expect(document.activeElement).toBe(button)
})

it('preserves focus and selection while typing in another input', () => {
  const editor = render(createElement('input', { defaultValue: 'Renaming a session' }))
  const input = get(editor.container, 'input')
  input.focus()
  input.setSelectionRange(3, 7)
  const view = render(createElement(SelectedChat))
  act(() => select('b'))
  expect(view.container.querySelector('textarea')).not.toBeNull()
  expect(document.activeElement).toBe(input)
  expect([input.selectionStart, input.selectionEnd]).toEqual([3, 7])
  act(() => useMoly.setState({ drafts: { b: 'Updated draft' } }))
  expect(document.activeElement).toBe(input)
})

it('focuses after the palette text field closes during selection', () => {
  function WithPalette(): React.JSX.Element {
    const open = useMoly((store) => store.paletteOpen)
    return createElement(
      'div',
      null,
      open && createElement('dialog', { open: true }, createElement('input')),
      createElement(SelectedChat)
    )
  }
  useMoly.setState({ paletteOpen: true })
  const view = render(createElement(WithPalette))
  get(view.container, 'input').focus()
  act(() => {
    useMoly.setState({ paletteOpen: false })
    select('b')
  })
  expect(document.activeElement).toBe(get(view.container, 'textarea'))
})

it('does not take focus from an open dialog', () => {
  const dialog = render(createElement('dialog', { open: true }, createElement('button')))
  const button = get(dialog.container, 'button')
  button.focus()
  render(createElement(SelectedChat))
  act(() => select('b'))
  expect(document.activeElement).toBe(button)
})

it('focuses when reopening the current session after moving focus away', () => {
  const opener = render(createElement('button', null, 'Open session'))
  const view = render(createElement(SelectedChat))
  act(() => select('a'))
  get(opener.container, 'button').focus()
  act(() => select('a'))
  expect(document.activeElement).toBe(get(view.container, 'textarea'))
})

it('keeps focus off the composer for a pending permission and allows with a', async () => {
  const respondPermission = vi.fn(async () => {})
  Object.assign(window.moly, { respondPermission })
  const request = { ...shownRequest, sessionId: 'b', helper: undefined }
  useMoly.setState({ requests: [request] })
  const view = render(createElement(SelectedChat))
  await act(async () => select('b'))
  expect(document.activeElement).not.toBe(get(view.container, 'textarea'))
  act(() => {
    document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true }))
  })
  expect(respondPermission).toHaveBeenCalledWith(request.requestId, 'yes')
})

it('retains the focus request when selectCreated precedes the session state', () => {
  const view = render(createElement(SelectedChat))
  act(() => selectCreated('created'))
  expect(view.container.querySelector('textarea')).toBeNull()
  expect(useMoly.getState().composerFocusFor).toBe('created')
  const state = useMoly.getState().state
  if (!state) throw new Error('Missing state')
  act(() =>
    apply({
      type: 'state',
      state: {
        ...state,
        sessions: [...state.sessions, sessionOf('created', { taskId: 'task' })]
      }
    })
  )
  expect(document.activeElement).toBe(get(view.container, 'textarea'))
  expect(useMoly.getState().composerFocusFor).toBeNull()
})

it('keeps the composer usable while replies load and Other focuses it without sending', async () => {
  const dismissQuickReplies = vi.fn(async () => {})
  const sendQuickReply = vi.fn(async () => ({}))
  Object.assign(window.moly, { dismissQuickReplies, sendQuickReply })
  const view = render(createElement(SelectedChat))
  await act(async () => select('a'))
  const value = { id: 'q', kind: 'generated' as const, question: '', loading: true, replies: [] }
  act(() => apply({ type: 'quick-replies', sessionId: 'a', value }))
  const input = get(view.container, 'textarea')
  expect(input.disabled).toBe(false)
  expect(view.container.querySelector('[aria-label="Preparing replies"]')).not.toBeNull()
  act(() =>
    apply({
      type: 'quick-replies',
      sessionId: 'a',
      value: {
        ...value,
        loading: false,
        replies: [
          { text: 'Yes', recommended: true },
          { text: 'No', recommended: false }
        ]
      }
    })
  )
  const other = button(view.container, 'Something else? Type it below')
  other.focus()
  await click(other)
  expect(document.activeElement).toBe(input)
  expect(dismissQuickReplies).not.toHaveBeenCalled()
  expect(sendQuickReply).not.toHaveBeenCalled()
  expect(view.container.textContent).not.toContain('Something else? Type it below')
})

async function typeText(input: HTMLTextAreaElement, text: string): Promise<void> {
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set
    if (!setter) throw new Error('Missing value setter')
    setter.call(input, text)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

it('folds replies to a summary when typing and sends a clicked answer once', async () => {
  const dismissQuickReplies = vi.fn(async () => {})
  const sendQuickReply = vi.fn(async () => ({}))
  Object.assign(window.moly, { dismissQuickReplies, sendQuickReply })
  const view = render(createElement(SelectedChat))
  await act(async () => select('a'))
  const value = {
    id: 'q',
    kind: 'generated' as const,
    question: 'File it?',
    loading: false,
    replies: [{ text: 'Yes', recommended: true }]
  }
  act(() => apply({ type: 'quick-replies', sessionId: 'a', value }))
  await typeText(get(view.container, 'textarea'), 'My reply')
  expect(dismissQuickReplies).not.toHaveBeenCalled()
  expect(button(view.container, 'Claude asks · 1 option·File it?')).toBeDefined()
  expect(view.container.querySelector('.qc-row')).toBeNull()
  expect(useMoly.getState().quickReplies.a).toEqual(value)
  act(() => useMoly.setState({ drafts: {} }))
  act(() => apply({ type: 'quick-replies', sessionId: 'a', value: { ...value, id: 'next' } }))
  await click(get(view.container, 'button[data-recommended]'))
  expect(sendQuickReply).toHaveBeenCalledExactlyOnceWith('a', 'next', [0])
  expect(view.container.textContent).not.toContain('Something else? Type it below')
})

it('folds a native question when typing into an existing draft', async () => {
  const dismissQuickReplies = vi.fn(async () => {})
  Object.assign(window.moly, { dismissQuickReplies })
  useMoly.setState({ drafts: { a: 'existing draft' } })
  const view = render(createElement(SelectedChat))
  await act(async () => select('a'))
  act(() =>
    apply({
      type: 'quick-replies',
      sessionId: 'a',
      value: {
        id: 'native',
        kind: 'native',
        loading: false,
        multiple: false,
        secret: false,
        question: 'Proceed?',
        replies: [{ text: 'Yes', recommended: false }]
      }
    })
  )
  const input = get(view.container, 'textarea')
  await typeText(input, 'new draft')
  expect(button(view.container, 'Claude asks · 1 option·Proceed?')).toBeDefined()
  expect(dismissQuickReplies).not.toHaveBeenCalled()
})

it('scales the transcript and composer and shares the size across sessions', () => {
  mockMoly({
    updateSettings: async () => defaultState(),
    openSession: async () => {},
    getOptions: async () => [],
    getSessionIdentity: async () => null
  })
  const view = render(createElement(SelectedChat))
  act(() => {
    select('a')
    changeChatTextSize('chatTextIncrease')
  })
  for (const sessionId of ['a', 'b']) {
    act(() => select(sessionId))
    const column = view.container.querySelector<HTMLElement>('.chat-text')
    expect(column?.style.zoom).toBe('1.1')
    expect(column?.querySelector('textarea')).not.toBeNull()
    expect(column?.querySelector('[role="region"]')).not.toBeNull()
    expect(column?.parentElement?.style.zoom).toBe('')
  }
})

it('includes messages, code, steps, handovers, the queue and quick replies in the chat size boundary', () => {
  const state = defaultState()
  state.tasks = [taskOf('task')]
  state.sessions = [sessionOf('a', { taskId: 'task', handoverFile: '/handover.md' })]
  state.pendingPrompts = [
    {
      id: 'queued',
      sessionId: 'a',
      text: 'Queued message',
      status: 'queued',
      images: [],
      createdAt: '2026-11-14T00:00:00Z',
      origin: 'user',
      fromSessionId: null,
      startsTurn: true
    }
  ]
  state.settings.chatTextSize = 200
  useMoly.setState({
    state,
    selectedSessionId: 'a',
    chats: {
      a: [
        { kind: 'user', id: 'u', turnId: 't', content: [{ type: 'text', text: 'User message' }] },
        {
          kind: 'agent',
          id: 'a',
          turnId: 't',
          content: [{ type: 'text', text: 'Message with `code`' }]
        },
        {
          kind: 'tool',
          id: 'tool',
          turnId: 't',
          title: 'Read file',
          toolName: 'Read',
          startedAt: '2026-11-14T00:00:00Z',
          status: 'completed',
          content: [],
          output: 'done'
        },
        { kind: 'turn-end', id: 'end', turnId: 't', stopReason: 'end_turn' }
      ]
    },
    quickReplies: {
      a: {
        kind: 'generated',
        id: 'q',
        question: 'Continue?',
        loading: false,
        replies: [{ text: 'Proceed', recommended: true }]
      }
    }
  })
  const { container } = render(createElement(SelectedChat))
  const column = container.querySelector<HTMLElement>('.chat-text')
  expect(column?.style.zoom).toBe('2')
  for (const text of [
    'User message',
    'Message with',
    '1 step',
    'Queued message',
    'Proceed',
    '/handover.md'
  ]) {
    expect(column?.textContent).toContain(text)
  }
  expect(column?.querySelector('code')?.textContent).toBe('code')
  expect(column?.querySelector('textarea')).not.toBeNull()
})

it('remembers collapse and expansion independently across session switches', async () => {
  const value = {
    id: 'q',
    kind: 'generated' as const,
    loading: false,
    question: 'Continue?',
    replies: [{ text: 'Yes', recommended: false }]
  }
  for (const sessionId of ['a', 'b']) apply({ type: 'quick-replies', sessionId, value })
  const view = render(createElement(SelectedChat))
  await act(async () => select('a'))
  await click(button(view.container, 'Collapse question'))
  await act(async () => select('b'))
  expect(view.container.querySelector('.qc-row')).not.toBeNull()
  await act(async () => select('a'))
  expect(view.container.querySelector('.qc-row')).toBeNull()
  await click(button(view.container, 'Claude asks · 1 option·Continue?'))
  await act(async () => select('b'))
  await act(async () => select('a'))
  expect(view.container.querySelector('.qc-row')).not.toBeNull()
})

it('Esc preserves the question until a custom answer is submitted or the agent clears it', async () => {
  const dismissQuickReplies = vi.fn(async () => {})
  const sendPrompt = vi.fn(async () => ({}))
  Object.assign(window.moly, { dismissQuickReplies, sendPrompt })
  const value = {
    id: 'q',
    kind: 'generated' as const,
    loading: false,
    question: 'Continue?',
    replies: [{ text: 'Yes', recommended: false }]
  }
  useMoly.setState({ drafts: { a: 'My answer' } })
  const view = render(createElement(SelectedChat))
  await act(async () => select('a'))
  act(() => apply({ type: 'quick-replies', sessionId: 'a', value }))
  act(() =>
    get(view.container, 'textarea').dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })
    )
  )
  expect(useMoly.getState().quickReplies.a).toEqual(value)
  expect(useMoly.getState().quickRepliesCollapsed.a).toBe(true)
  expect(dismissQuickReplies).not.toHaveBeenCalled()
  await act(async () => submitPrompt('a', 'My answer', null))
  expect(useMoly.getState().quickReplies.a).toBeUndefined()
  expect(dismissQuickReplies).toHaveBeenCalledExactlyOnceWith('a', 'q')
  act(() => apply({ type: 'quick-replies', sessionId: 'a', value }))
  expect(view.container.textContent).toContain('Continue?')
  act(() => apply({ type: 'quick-replies', sessionId: 'a', value: null }))
  expect(view.container.textContent).not.toContain('Continue?')
})

it('opens a new short question expanded after answering a collapsed question', async () => {
  const dismissQuickReplies = vi.fn(async () => {})
  const sendPrompt = vi.fn(async () => ({}))
  Object.assign(window.moly, { dismissQuickReplies, sendPrompt })
  const value = {
    id: 'q',
    kind: 'generated' as const,
    loading: false,
    question: 'Continue?',
    replies: [{ text: 'Yes', recommended: false }]
  }
  const view = render(createElement(SelectedChat))
  await act(async () => select('a'))
  act(() => apply({ type: 'quick-replies', sessionId: 'a', value }))
  await click(button(view.container, 'Collapse question'))
  expect(view.container.querySelector('.qc-row')).toBeNull()
  await act(async () => submitPrompt('a', 'My answer', null))
  expect(useMoly.getState().quickRepliesCollapsed.a).toBeUndefined()
  act(() => apply({ type: 'quick-replies', sessionId: 'a', value: { ...value, id: 'next' } }))
  expect(view.container.querySelector('.qc-row')).not.toBeNull()
  expect(button(view.container, 'Collapse question')).toBeDefined()
})

it('measures the question card against the zoomed chat column', async () => {
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(function (
    this: HTMLElement
  ) {
    return this.classList.contains('chat-text') ? 400 : 4000
  })
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(200)
  const view = render(createElement(SelectedChat))
  await act(async () => select('a'))
  act(() =>
    apply({
      type: 'quick-replies',
      sessionId: 'a',
      value: {
        id: 'q',
        kind: 'generated',
        loading: false,
        question: 'Continue?',
        replies: [{ text: 'Yes', recommended: false }]
      }
    })
  )
  expect(useMoly.getState().quickRepliesCollapsed.a).toBe(true)
  expect(view.container.querySelector('.qc-row')).toBeNull()
})

it('expands while typing without losing composer text or cursor and keeps the chosen fold state on clearing', async () => {
  const view = render(createElement(SelectedChat))
  await act(async () => select('a'))
  act(() =>
    apply({
      type: 'quick-replies',
      sessionId: 'a',
      value: {
        id: 'q',
        kind: 'generated',
        loading: false,
        question: 'Continue?',
        replies: [{ text: 'Yes', recommended: false }]
      }
    })
  )
  const input = get(view.container, 'textarea')
  await typeText(input, 'My answer')
  input.setSelectionRange(2, 4)
  const summary = button(view.container, 'Claude asks · 1 option·Continue?')
  const down = new MouseEvent('mousedown', { bubbles: true, cancelable: true })
  act(() => {
    if (summary.dispatchEvent(down)) summary.focus()
  })
  await click(summary)
  expect(view.container.querySelector('.qc-row')).not.toBeNull()
  expect(document.activeElement).toBe(input)
  expect(input.value).toBe('My answer')
  expect([input.selectionStart, input.selectionEnd]).toEqual([2, 4])
  await typeText(input, 'My longer answer')
  expect(view.container.querySelector('.qc-row')).not.toBeNull()
  await typeText(input, '')
  expect(view.container.querySelector('.qc-row')).not.toBeNull()
  await typeText(input, 'Another answer')
  expect(view.container.querySelector('.qc-row')).toBeNull()
  await typeText(input, '')
  expect(button(view.container, 'Claude asks · 1 option·Continue?')).toBeDefined()
})

it('keeps a tool question until the sent custom text is accepted as its answer', async () => {
  let accept: (() => void) | undefined
  const sendPrompt = vi.fn(
    () =>
      new Promise<Record<string, never>>((resolve) => {
        accept = () => resolve({})
      })
  )
  const dismissQuickReplies = vi.fn(async () => {})
  Object.assign(window.moly, { sendPrompt, dismissQuickReplies })
  const value = {
    id: 'native',
    kind: 'native' as const,
    loading: false as const,
    multiple: false,
    secret: false,
    question: 'Continue?',
    replies: [{ text: 'Yes', recommended: false }]
  }
  const view = render(createElement(SelectedChat))
  await act(async () => select('a'))
  act(() => apply({ type: 'quick-replies', sessionId: 'a', value }))
  await typeText(get(view.container, 'textarea'), 'My custom answer')
  let sent: Promise<void> | undefined
  act(() => {
    sent = submitPrompt('a', 'My custom answer', null)
  })
  expect(sendPrompt).toHaveBeenCalledExactlyOnceWith('a', 'My custom answer', [])
  expect(button(view.container, 'Claude asks · 1 option·Continue?')).toBeDefined()
  expect(dismissQuickReplies).not.toHaveBeenCalled()
  await act(async () => {
    accept?.()
    await sent
  })
  expect(button(view.container, 'Claude asks · 1 option·Continue?')).toBeDefined()
  expect(dismissQuickReplies).not.toHaveBeenCalled()
  act(() => apply({ type: 'quick-replies', sessionId: 'a', value: null }))
  expect(view.container.textContent).not.toContain('Continue?')
})
