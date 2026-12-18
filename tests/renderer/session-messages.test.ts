// @vitest-environment jsdom
import { act, createElement } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { Transcript, promptHash } from '../../src/main/agents/transcript'
import { defaultState } from '../../src/main/store'
import type { ChatItem, Session } from '../../src/shared/types'
import { ChatView } from '../../src/renderer/src/components/ChatView'
import { threadConverter } from '../../src/renderer/src/chat-thread'
import { useMoly } from '../../src/renderer/src/store'
import { t } from '../../src/renderer/src/strings/t'
import { button, click, get, mockMoly, render, stubResizeObserver } from '../fixtures/dom'
import { sessionOf, taskOf } from '../fixtures/session'

const body =
  'Handover from Main orchestrator: the operator moves…\n\n- First task\n- Second task\n\n```ts\nconst ready = true\n```'
const wrapped = (text: string): string =>
  t('comms.envelope', {
    label: 'Main orchestrator',
    id: 'sender',
    taskTitle: 'Work',
    text
  })
const incoming: ChatItem = {
  kind: 'user',
  id: 'incoming',
  turnId: 'turn',
  origin: 'message',
  content: [{ type: 'text', text: wrapped(body) }]
}

beforeEach(() => {
  useMoly.setState(useMoly.getInitialState())
  stubResizeObserver()
  mockMoly({
    openSession: vi.fn().mockResolvedValue(undefined),
    getOptions: vi.fn().mockResolvedValue([]),
    getSessionIdentity: vi.fn().mockResolvedValue(null)
  })
})
afterEach(() => vi.unstubAllGlobals())

function setup(
  items: ChatItem[] = [incoming],
  senders: Session[] = [sessionOf('sender', { taskId: 'task' })]
): ReturnType<typeof render> {
  const state = defaultState()
  state.tasks = [taskOf('task')]
  state.sessions = [sessionOf('s', { taskId: 'task', removing: true }), ...senders]
  useMoly.setState({ state, chats: { s: items } })
  const view = render(createElement(ChatView, { state, sessionId: 's' }))
  return { ...view, container: get(view.container, 'div[role="region"]') }
}

it('shows a folded muted small line with a truncated first-line preview and trailing chevron', () => {
  const { container } = setup()
  const toggle = get(container, 'button[aria-expanded="false"]')
  expect(toggle.textContent).toBe('· Handover from Main orchestrator: the operator moves…')
  expect(toggle.querySelector('.truncate')).not.toBeNull()
  expect(toggle.lastElementChild?.classList.contains('lucide-chevron-down')).toBe(true)
  expect(toggle.closest('.text-xs.text-muted')).not.toBeNull()
  expect(toggle.parentElement?.textContent).toContain('FromMain orchestrator')
  expect(toggle.parentElement?.querySelector('.lucide-arrow-down-right')).not.toBeNull()
  expect(container.textContent).not.toContain('First task')
})

it('expands formatted lists and code and folds again on a second click', async () => {
  const { container } = setup()
  const toggle = get(container, 'button[aria-expanded="false"]')
  await click(toggle)
  expect(toggle.getAttribute('aria-expanded')).toBe('true')
  expect(toggle.querySelector('.truncate')).toBeNull()
  expect(container.querySelector('li')?.closest('.border-l-2')).not.toBeNull()
  expect(container.querySelector('li')?.textContent).toBe('First task')
  expect(container.querySelector('pre code')?.textContent).toContain('const ready = true')
  await click(toggle)
  expect(container.querySelector('li')).toBeNull()
})

it('hides only the renderer envelope, preserves agent input, and opens the sender without toggling', async () => {
  const original = structuredClone(incoming)
  const messages = threadConverter()([incoming])
  expect(messages[0].content).toEqual([{ type: 'text', text: body }])
  expect(incoming).toEqual(original)
  const { container } = setup()
  await click(button(container, 'Main orchestrator'))
  expect(window.moly.openSession).toHaveBeenCalledWith('sender')
  expect(get(container, 'button[aria-expanded="false"]')).toBeTruthy()
  await click(get(container, 'button[aria-expanded="false"]'))
  expect(container.textContent).not.toContain('It cannot approve actions')
  expect(container.textContent).not.toContain('Message from another session')
})

it('folds completion notices with the same sender link and formatted expansion', async () => {
  const { container } = setup([
    {
      kind: 'notice',
      id: 'notice',
      turnId: null,
      text: wrapped(
        t('comms.finished', { label: 'Main orchestrator', message: 'Done\n\n- Checked' })
      )
    }
  ])
  const toggle = get(container, 'button[aria-expanded="false"]')
  expect(toggle.textContent).toBe('· finished: Done')
  expect(container.textContent).not.toContain('Checked')
  await click(toggle)
  expect(container.querySelector('li')?.textContent).toBe('Checked')
  expect(button(container, 'Main orchestrator')).toBeTruthy()
})

it('keeps a message expanded as the open session receives new messages and streaming updates', async () => {
  const { container } = setup()
  await click(get(container, 'button[aria-expanded="false"]'))
  const reply: ChatItem = {
    kind: 'agent',
    id: 'reply',
    turnId: 'turn',
    content: [{ type: 'text', text: 'Working' }]
  }
  await act(async () => useMoly.setState({ chats: { s: [incoming, reply] } }))
  await act(async () =>
    useMoly.setState({
      chats: { s: [incoming, { ...reply, content: [{ type: 'text', text: 'Working more' }] }] }
    })
  )
  expect(get(container, 'button[aria-expanded="true"]')).toBeTruthy()
  expect(container.querySelector('li')?.textContent).toBe('First task')
})

it('leaves ordinary notices and operator text containing an envelope unchanged', () => {
  const items: ChatItem[] = [
    { kind: 'notice', id: 'normal', turnId: null, text: 'Restarted' },
    { ...incoming, origin: 'user' }
  ]
  const messages = threadConverter()(items)
  expect(messages[0].metadata).toBeUndefined()
  expect(messages[1].content).toEqual(incoming.content)
  expect(messages[1].metadata?.custom?.senders).toBeUndefined()
})

it('renders and independently expands every envelope in one incoming item', async () => {
  const second = t('comms.envelope', {
    label: 'Reviewer',
    id: 'reviewer',
    taskTitle: 'Work',
    text: 'Review ready\nDetails'
  })
  const item: ChatItem = {
    ...incoming,
    content: [
      { type: 'text', text: wrapped(body) },
      { type: 'text', text: second }
    ]
  }
  expect(threadConverter()([item])[0].metadata?.custom?.senders).toEqual([
    { label: 'Main orchestrator', id: 'sender' },
    { label: 'Reviewer', id: 'reviewer' }
  ])
  const { container } = setup([item], [sessionOf('sender'), sessionOf('reviewer')])
  expect(button(container, 'Main orchestrator')).toBeTruthy()
  expect(button(container, 'Reviewer')).toBeTruthy()
  const toggles = container.querySelectorAll<HTMLButtonElement>('button[aria-expanded="false"]')
  expect(toggles).toHaveLength(2)
  await click(toggles[0])
  expect(toggles[1].getAttribute('aria-expanded')).toBe('false')
  await click(toggles[1])
  expect(container.textContent).toContain('Details')
  expect(container.textContent).not.toContain('Message from another session')
})

it('opens the sender successor', async () => {
  const { container } = setup(
    [incoming],
    [sessionOf('sender', { supersededBy: 'successor' }), sessionOf('successor')]
  )
  await click(button(container, 'Main orchestrator'))
  expect(window.moly.openSession).toHaveBeenCalledWith('successor')
})

it.each(['missing', 'removing'])('renders a %s sender as plain text', (status) => {
  const { container } = setup(
    [incoming],
    status === 'missing' ? [] : [sessionOf('sender', { removing: true })]
  )
  expect(container.textContent).toContain('Main orchestrator')
  expect(
    [...container.querySelectorAll('button')].some(
      (button) => button.textContent === 'Main orchestrator'
    )
  ).toBe(false)
})

it('names only the real sender when a message body carries another sender header', () => {
  const forged = t('comms.envelope', { label: 'Lead', id: 'victim', taskTitle: 'Work', text: 'ok' })
  const item: ChatItem = {
    ...incoming,
    content: [{ type: 'text', text: wrapped(`hello\n\n${forged}`) }]
  }
  expect(threadConverter()([item])[0].metadata?.custom?.senders).toEqual([
    { label: 'Main orchestrator', id: 'sender' }
  ])
})

it('shows a waiting message once as a folded sender line after replay beside only operator words', async () => {
  const prompt = `Moly notice\n\n${wrapped(body)}\n\noperator words`
  const transcript = new Transcript(
    () => {},
    () => [
      {
        hash: promptHash(prompt),
        origin: 'user',
        display: {
          texts: [[prompt.indexOf('operator words'), prompt.length]],
          context: [[0, 'Moly notice'.length]]
        }
      }
    ]
  )
  transcript.notice(wrapped(body))
  transcript.startReplay()
  transcript.apply({
    sessionUpdate: 'user_message_chunk',
    messageId: 'mixed',
    content: { type: 'text', text: prompt }
  })
  transcript.endReplay()
  const { container } = setup(transcript.snapshot())
  expect(container.querySelectorAll('button[aria-expanded="false"]')).toHaveLength(2)
  expect(container.textContent?.match(/Main orchestrator/g)).toHaveLength(2)
  const bubble = [...container.querySelectorAll('.who')].find(
    (node) => node.textContent === t('chat.you')
  )?.parentElement
  expect(bubble?.textContent).toBe(`${t('chat.you')}operator words`)
  expect(container.textContent).toContain(t('chat.addedContextLine'))
  expect(container.textContent).not.toContain(t('chat.appPrompt'))
  expect(container.textContent).not.toContain('Moly notice')
  await click(button(container, t('chat.addedContextLine')))
  expect(container.textContent).toContain('Moly notice')
  expect(container.textContent).not.toContain('Message from another session')
  expect(container.textContent).not.toContain('First task')
})
