// @vitest-environment jsdom
import { createElement } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { ToolSteps } from '../../src/renderer/src/components/aui/ToolSteps'
import { Transcript } from '../../src/main/agents/transcript'
import { AcpToolCallRenderer } from '@agentclientprotocol/claude-agent-acp/dist/tool-calls/renderer.js'
import { MISSING_TOOL_RESULT, threadConverter } from '../../src/renderer/src/chat-thread'
import type { ChatItem } from '../../src/shared/types'
import { ChatView } from '../../src/renderer/src/components/ChatView'
import { useMoly } from '../../src/renderer/src/store'
import { defaultState } from '../../src/main/store'
import { sessionOf, taskOf } from '../fixtures/session'
import { button, click, render, mockMoly } from '../fixtures/dom'

const step = (
  id: string,
  status: 'completed' | 'failed' | 'in_progress' = 'completed'
): Extract<ChatItem, { kind: 'tool' }> => ({
  kind: 'tool',
  id,
  turnId: 'turn',
  title: id,
  toolName: null,
  status,
  startedAt: '2026-11-13T12:00:00Z',
  completedAt: '2026-11-13T12:01:20Z',
  content: [],
  output: `${id} output`
})
beforeEach(() => {
  mockMoly({})
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe = vi.fn()
      unobserve = vi.fn()
      disconnect = vi.fn()
    }
  )
  useMoly.setState(useMoly.getInitialState())
})

afterEach(() => {
  vi.unstubAllGlobals()
})

it('folds consecutive tools between intact agent messages and leaves failures outside', () => {
  const message = (id: string): ChatItem => ({
    kind: 'agent',
    id,
    turnId: 'turn',
    content: [{ type: 'text', text: id }]
  })
  const content = threadConverter()([
    message('before'),
    step('read'),
    step('search'),
    message('after'),
    step('bad', 'failed'),
    step('edit')
  ])[0].content
  expect(content).toMatchObject([
    { type: 'text', text: 'before' },
    { type: 'tool-call', args: { steps: [{ title: 'read' }, { title: 'search' }] } },
    { type: 'text', text: 'after' },
    { type: 'tool-call', isError: true, args: { title: 'bad' } },
    { type: 'tool-call', args: { steps: [{ title: 'edit' }] } }
  ])
})

it('collapses completed steps with elapsed time and toggles their original rows', async () => {
  const view = render(createElement(ToolSteps, { steps: [step('read'), step('search')] }))
  const toggle = button(view.container, '2 steps · 1m 20s')
  expect(view.container.textContent).not.toContain('read output')
  await click(toggle)
  expect(toggle.getAttribute('aria-expanded')).toBe('true')
  expect(view.container.textContent).toContain('read output')
  expect(view.container.textContent).toContain('search output')
  await click(toggle)
  expect(view.container.textContent).not.toContain('read output')
})

it('uses singular for one step and omits duration for history missing completion times', () => {
  const old = step('read')
  delete old.completedAt
  const view = render(createElement(ToolSteps, { steps: [old] }))
  expect(button(view.container, '1 step')).toBeDefined()
  view.rerender(createElement(ToolSteps, { steps: [old, step('search')] }))
  expect(button(view.container, '2 steps')).toBeDefined()
})

it('moves a newly failed tool out of its block without hiding its output', () => {
  const convert = threadConverter()
  convert([step('read'), step('bad', 'in_progress')])
  expect(convert([step('read'), step('bad', 'failed')])[0].content).toMatchObject([
    { args: { steps: [{ title: 'read' }] } },
    { args: { title: 'bad', status: 'failed' }, result: 'bad output', isError: true }
  ])
})

it('keeps a permission request visible alongside a collapsed block in the chat', () => {
  const state = defaultState()
  state.tasks = [taskOf('task')]
  state.sessions = [sessionOf('s', { taskId: 'task', status: 'idle', removing: true })]
  useMoly.setState({
    chats: { s: [step('read')] },
    requests: [
      {
        type: 'permission-request',
        askedAt: '2026-01-01T00:00:00.000Z',
        sessionId: 's',
        acpSessionId: 'acp',
        requestId: 'request',
        toolKind: null,
        title: 'pwd',
        toolCall: { toolCallId: 'permission', kind: 'execute', title: 'pwd' },
        options: [{ optionId: 'allow', name: 'Allow', kind: 'allow_once' }]
      }
    ]
  })
  const view = render(createElement(ChatView, { state, sessionId: 's' }))
  expect(button(view.container, '1 step · 1m 20s').getAttribute('aria-expanded')).toBe('false')
  expect(view.container.textContent).toContain('wants to run a command')
  expect(view.container.textContent).toContain('pwd')
  expect(view.container.textContent).toContain('Allow')
})

it('keeps thoughts between tools in one fold and shows them in order on expansion', async () => {
  const thought: ChatItem = {
    kind: 'thought',
    id: 'thought',
    turnId: 'turn',
    content: [{ type: 'text', text: 'Next file' }]
  }
  const convert = threadConverter()
  const items = [step('read'), thought, step('search')]
  const content = convert(items)[0].content
  expect(content).toMatchObject([
    {
      args: { steps: [{ title: 'read' }, { text: 'Next file' }, { title: 'search' }] }
    }
  ])
  expect(content).toHaveLength(1)
  const state = defaultState()
  state.tasks = [taskOf('task')]
  state.sessions = [sessionOf('s', { taskId: 'task', status: 'idle', removing: true })]
  useMoly.setState({ chats: { s: items } })
  const view = render(createElement(ChatView, { state, sessionId: 's' }))
  await click(button(view.container, '2 steps · 1m 20s'))
  await click(button(view.container, 'Thinking'))
  expect(view.container.textContent).toMatch(/read output.*Next file.*search output/s)
})

it('shows only the count after replaying a session from the agent', () => {
  const transcript = new Transcript(() => {})
  transcript.startReplay()
  for (const id of ['read', 'search']) {
    transcript.apply({
      sessionUpdate: 'tool_call',
      toolCallId: id,
      title: id,
      status: 'in_progress'
    })
    transcript.apply({ sessionUpdate: 'tool_call_update', toolCallId: id, status: 'completed' })
  }
  transcript.endReplay()
  const state = defaultState()
  state.tasks = [taskOf('task')]
  state.sessions = [sessionOf('s', { taskId: 'task', status: 'idle', removing: true })]
  useMoly.setState({ chats: { s: transcript.snapshot() } })
  const view = render(createElement(ChatView, { state, sessionId: 's' }))
  expect(button(view.container, '2 steps')).toBeDefined()
})

it.each([
  ['2026-11-13T12:00:00.900Z', '2 steps'],
  ['2026-11-13T11:59:59Z', '2 steps'],
  ['2026-11-13T12:01:00Z', '2 steps · 1m 00s'],
  ['2026-11-13T12:01:20Z', '2 steps · 1m 20s']
])('uses wall time through the last completion %s', (completedAt, label) => {
  const view = render(
    createElement(ToolSteps, {
      steps: [
        { ...step('read'), completedAt: '2026-11-13T12:00:01Z' },
        { ...step('search'), startedAt: '2026-11-13T12:00:00.500Z', completedAt }
      ]
    })
  )
  expect(button(view.container, label)).toBeDefined()
})

it('shows a dangling helper tool as interrupted without an error triangle', async () => {
  const item = step('helper', 'failed')
  item.output = ''
  item.content = [
    {
      type: 'content',
      content: {
        type: 'text',
        text: MISSING_TOOL_RESULT
      }
    }
  ]
  const state = defaultState()
  state.tasks = [taskOf('task')]
  state.sessions = [sessionOf('s', { taskId: 'task', status: 'idle' })]
  useMoly.setState({ chats: { s: [item] } })
  const view = render(createElement(ChatView, { state, sessionId: 's' }))
  expect(threadConverter()([item])[0].content).toMatchObject([
    { args: { steps: [{ status: 'interrupted', output: 'Interrupted' }] } }
  ])
  await click(button(view.container, '1 step · 1m 20s'))
  expect(view.container.textContent).toContain('Interrupted')
  expect(view.container.querySelector('.text-st-error')).toBeNull()
  expect(view.container.textContent).not.toContain('Session stopped')
})

it('matches the adapter text for a missing tool result', () => {
  const update = new AcpToolCallRenderer().unfinished({ toolCallId: 'tool', ran: true })
  expect(update).toMatchObject({
    content: [{ type: 'content', content: { type: 'text', text: MISSING_TOOL_RESULT } }]
  })
})
