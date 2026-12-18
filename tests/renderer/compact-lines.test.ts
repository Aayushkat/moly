// @vitest-environment jsdom
import { act, createElement } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { defaultState } from '../../src/main/store'
import type { ChatItem } from '../../src/shared/types'
import { ChatView } from '../../src/renderer/src/components/ChatView'
import { threadConverter } from '../../src/renderer/src/chat-thread'
import { useMoly } from '../../src/renderer/src/store'
import { t } from '../../src/renderer/src/strings/t'
import { button, click, mockMoly, render, stubResizeObserver } from '../fixtures/dom'
import { sessionOf, taskOf } from '../fixtures/session'

const text = (text: string): { type: 'text'; text: string } => ({ type: 'text', text })
const handover: ChatItem[] = [
  {
    kind: 'user',
    id: 'request',
    turnId: 'turn',
    origin: 'compact',
    process: 'handover',
    content: [text('Write handover')]
  },
  {
    kind: 'tool',
    id: 'tool',
    turnId: 'turn',
    title: 'Read files',
    status: 'completed',
    toolName: null,
    content: [],
    startedAt: '',
    output: 'Read output'
  },
  { kind: 'agent', id: 'reply', turnId: 'turn', content: [text('Detailed handover')] }
]

beforeEach(() => {
  useMoly.setState(useMoly.getInitialState())
  stubResizeObserver()
  mockMoly({
    readHandover: vi.fn().mockResolvedValue('Saved handover'),
    openSession: vi.fn().mockResolvedValue(undefined),
    getOptions: vi.fn().mockResolvedValue([]),
    getSessionIdentity: vi.fn().mockResolvedValue(null)
  })
})
afterEach(() => vi.unstubAllGlobals())

function setup(
  items: ChatItem[],
  overrides: Parameters<typeof sessionOf>[1] = {}
): ReturnType<typeof render> & { state: ReturnType<typeof defaultState> } {
  const state = defaultState()
  state.tasks = [taskOf('task')]
  state.sessions = [
    sessionOf('s', { taskId: 'task', status: 'running', removing: true, ...overrides })
  ]
  useMoly.setState({ chats: { s: items } })
  return { state, ...render(createElement(ChatView, { state, sessionId: 's' })) }
}

it('folds the live handover, expands its existing steps and reply, and opens the successor', async () => {
  const view = setup(handover)
  expect(view.container.textContent).not.toContain('Detailed handover')
  expect(view.container.textContent).not.toContain('Read files')
  await click(button(view.container, t('chat.handoverWriting')))
  expect(view.container.textContent).toContain('Detailed handover')
  await click(button(view.container, '1 step'))
  expect(view.container.textContent).toContain('Read output')
  await act(async () =>
    useMoly.setState({
      chats: {
        s: handover.with(2, {
          kind: 'agent',
          id: 'reply',
          turnId: 'turn',
          content: [text('Updated handover')]
        })
      }
    })
  )
  expect(view.container.textContent).toContain('Updated handover')
  await click(button(view.container, t('chat.handoverWriting')))
  await act(async () =>
    useMoly.setState({
      chats: {
        s: [
          { ...handover[0], compactOutcome: { status: 'written', sessionId: 'next' } } as ChatItem,
          ...handover.slice(1)
        ]
      }
    })
  )
  const state = {
    ...view.state,
    sessions: [
      sessionOf('s', { taskId: 'task', supersededBy: 'next', status: 'stopped' }),
      sessionOf('next', { taskId: 'task' })
    ]
  }
  view.rerender(createElement(ChatView, { state, sessionId: 's' }))
  expect(button(view.container, t('chat.handoverWritten')).getAttribute('aria-expanded')).toBe(
    'false'
  )
  await click(button(view.container, t('chat.openNewSession')))
  expect(useMoly.getState().selectedSessionId).toBe('next')
})

it('folds the continuation, expands the full prompt and views the saved handover', async () => {
  const file = '/handoffs/s.md'
  const prompt = `${t('prompts.continueFromHandover', { file })} ${t('prompts.continueAfterCompact')}`
  const view = setup(
    [
      {
        kind: 'user',
        id: 'continue',
        turnId: 'next',
        origin: 'continue',
        process: 'continuation',
        content: [text(prompt)]
      }
    ],
    { handoverFile: file }
  )
  expect(view.container.textContent).not.toContain(prompt)
  expect(view.container.textContent).toContain('Continued from the previous session')
  await click(button(view.container, t('chat.continuedLine')))
  expect(view.container.textContent).toContain(prompt)
  await click(button(view.container, t('chat.continuedLine')))
  await click(button(view.container, t('chat.viewHandover')))
  expect(window.moly.readHandover).toHaveBeenCalledWith(file)
  expect(view.container.querySelector('dialog textarea')?.textContent).toBe('Saved handover')
  expect(view.container.textContent).not.toContain(prompt)
})

it('derives the completed fallback label from status and agent', async () => {
  const view = setup(handover)
  const fallback = t('compact.fallback', { agent: 'Claude' })
  await act(async () =>
    useMoly.setState({
      chats: {
        s: [
          { ...handover[0], compactOutcome: { status: 'native' } } as ChatItem,
          ...handover.slice(1),
          { kind: 'turn-end', id: 'end', turnId: 'turn', stopReason: 'end_turn' },
          {
            kind: 'user',
            id: 'native',
            turnId: 'native',
            origin: 'compact',
            content: [text('/compact')]
          }
        ]
      }
    })
  )
  expect(button(view.container, fallback).getAttribute('aria-expanded')).toBe('false')
  expect(view.container.textContent).not.toContain(t('chat.handoverWriting'))
  expect(view.container.textContent).not.toContain('Detailed handover')
  await click(button(view.container, fallback))
  expect(view.container.textContent).toContain('Detailed handover')
})

it('keeps native compact replies unfolded and folds a resume prompt without the handover link', () => {
  const items: ChatItem[] = [
    {
      kind: 'user',
      id: 'native',
      turnId: 'native',
      origin: 'compact',
      content: [text('/compact')]
    },
    { kind: 'agent', id: 'reply', turnId: 'native', content: [text('Native reply')] },
    {
      kind: 'user',
      id: 'resume',
      turnId: 'resume',
      origin: 'continue',
      content: [text('Continue where you left off.')]
    }
  ]
  const view = setup(items, { handoverFile: '/handoffs/s.md' })
  expect(view.container.textContent).toContain('Native reply')
  expect(view.container.textContent).not.toContain('Continue where you left off.')
  expect(view.container.textContent).toContain(t('chat.askedToContinueLine'))
  expect(view.container.textContent).not.toContain(t('chat.continuedLine'))
  expect(view.container.textContent).not.toContain(t('chat.viewHandover'))
  const convert = threadConverter()
  convert(handover)
  expect(convert(items)).toEqual(threadConverter()(items))
})

it('shows the fallback after an empty handover reply and reconstructs it on reload', () => {
  const fallback = t('compact.fallback', { agent: 'Codex' })
  const items: ChatItem[] = [
    { ...handover[0], compactOutcome: { status: 'native' } } as ChatItem,
    { kind: 'turn-end', id: 'end', turnId: 'turn', stopReason: 'end_turn' }
  ]
  const convert = threadConverter()
  convert(items.slice(0, 1))
  expect(convert(items)).toEqual(threadConverter()(items))
  const view = setup(items, { agent: 'codex', status: 'idle' })
  expect(button(view.container, fallback).getAttribute('aria-expanded')).toBe('false')
})

it('shows the process before any agent output', () => {
  const view = setup(handover.slice(0, 1))
  expect(button(view.container, t('chat.handoverWriting'))).toBeTruthy()
})

it('folds continuation without a handover file regardless of prompt wording', async () => {
  const view = setup([
    {
      kind: 'user',
      id: 'c',
      turnId: 'c',
      origin: 'continue',
      process: 'continuation',
      content: [text('Changed continuation wording')]
    }
  ])
  expect(view.container.textContent).not.toContain('Changed continuation wording')
  expect(view.container.textContent).not.toContain(t('chat.viewHandover'))
  await click(button(view.container, t('chat.continuedLine')))
  expect(view.container.textContent).toContain('Changed continuation wording')
})

it.each(['stopped', 'failed', 'fallback'] as const)(
  'uses the own turn result: %s, even with a successor',
  (status) => {
    const view = setup([{ ...handover[0], compactOutcome: { status } } as ChatItem], {
      supersededBy: 'later'
    })
    expect(
      button(
        view.container,
        status === 'fallback'
          ? t('chat.compactFallback', { agent: 'Claude' })
          : t(status === 'failed' ? 'chat.compactFailed' : 'chat.compactStopped')
      )
    ).toBeTruthy()
    expect(view.container.textContent).not.toContain(t('chat.openNewSession'))
  }
)

it('does not infer markers from prompt or notice text', () => {
  const convert = threadConverter()
  const items: ChatItem[] = [
    { kind: 'user', id: 'u', turnId: 'u', origin: 'compact', content: [text('Write handover')] },
    { kind: 'notice', id: 'n', turnId: null, text: t('compact.fallback', { agent: 'Claude' }) }
  ]
  expect(convert(items).map((message) => message.role)).toEqual(['user', 'system'])
})

it('shows the process while its request is still queued', () => {
  const view = setup([])
  const state = {
    ...view.state,
    pendingPrompts: [
      {
        id: 'queued',
        sessionId: 's',
        origin: 'compact' as const,
        process: 'handover' as const,
        text: 'Queued handover instructions',
        status: 'queued' as const,
        startsTurn: true,
        images: [],
        fromSessionId: null,
        createdAt: ''
      }
    ]
  }
  view.rerender(createElement(ChatView, { state, sessionId: 's' }))
  expect(button(view.container, t('chat.handoverWriting'))).toBeTruthy()
})

it.each(['cancelled', 'error', 'replayed'])(
  'finalizes a handover ended with %s before its result arrives',
  (stopReason) => {
    const view = setup([...handover, { kind: 'turn-end', id: 'end', turnId: 'turn', stopReason }])
    expect(
      button(
        view.container,
        t(stopReason === 'error' ? 'chat.compactFailed' : 'chat.compactStopped')
      )
    ).toBeTruthy()
  }
)

it('keeps failed handover tools visible while the process is folded', async () => {
  const failed: ChatItem = {
    kind: 'tool',
    id: 'failed',
    turnId: 'turn',
    title: 'Write failed',
    status: 'failed',
    toolName: null,
    content: [],
    startedAt: '',
    output: 'Permission denied'
  }
  const view = setup([...handover, failed])
  expect(view.container.textContent).toContain('Write failed')
  expect(view.container.textContent).toContain('Permission denied')
  expect(view.container.textContent).not.toContain('Detailed handover')
  await click(button(view.container, t('chat.handoverWriting')))
  expect(view.container.textContent?.split('Write failed')).toHaveLength(2)
})

it('labels native compaction separately from the single handover request', () => {
  const view = setup([
    ...handover,
    { kind: 'turn-end', id: 'end', turnId: 'turn', stopReason: 'end_turn' },
    { kind: 'user', id: 'native', turnId: 'native', origin: 'compact', content: [text('/compact')] }
  ])
  expect(
    view.container.textContent?.split(t('chat.compactLine', { agent: 'Claude' }))
  ).toHaveLength(2)
  expect(view.container.textContent).toContain(t('chat.compactingLine', { agent: 'Claude' }))
})

it('opens Handover written with full formatting while native compact runs', async () => {
  const view = setup(
    [
      { ...handover[0], compactOutcome: { status: 'written' } } as ChatItem,
      {
        kind: 'agent',
        id: 'reply',
        turnId: 'turn',
        content: [text('# Full handover\n\n- Next step\n\n```ts\nconst done = true\n```')]
      },
      {
        kind: 'user',
        id: 'native',
        turnId: 'native',
        origin: 'compact',
        content: [text('/compact')]
      }
    ],
    { removing: false }
  )
  await click(button(view.container, t('chat.handoverWritten')))
  expect(view.container.querySelector('h1')?.textContent).toBe('Full handover')
  expect(view.container.querySelector('ul li')?.textContent).toBe('Next step')
  expect(view.container.querySelector('pre code')?.textContent).toContain('const done = true')
})
