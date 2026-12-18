// @vitest-environment jsdom
import { createElement } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { ToolRow } from '../../src/renderer/src/components/aui/parts'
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
): Omit<Extract<ChatItem, { kind: 'tool' }>, 'input'> => ({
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

it('resolves current names at render and opens the raw call details', async () => {
  const state = defaultState()
  state.tasks = [taskOf('task', { title: 'molylab' })]
  state.sessions = [sessionOf('target', { taskId: 'task', name: 'Orchestrator' })]
  useMoly.setState({ state })
  const details = {
    ...step('read'),
    toolName: 'mcp__molylab__read_session',
    input: { id: 'target' }
  }
  const view = render(createElement(ToolRow, { details, result: 'answer' }))
  expect(view.container.textContent).toContain('Read session Orchestrator · molylab')
  expect(view.container.textContent).toContain('1m 20s')
  expect(view.container.querySelector('[title="mcp__molylab__read_session"]')).not.toBeNull()
  const toggle = button(view.container, 'Read session Orchestrator · molylab1m 20s')
  expect(toggle.type).toBe('button')
  expect(toggle.tabIndex).toBe(0)
  expect(toggle.getAttribute('aria-expanded')).toBe('false')
  await click(toggle)
  expect(toggle.getAttribute('aria-expanded')).toBe('true')
  expect(view.container.textContent).toContain('mcp__molylab__read_session')
  expect(view.container.querySelector('.tool-detail')?.textContent).toContain(
    'SessionOrchestrator · molylab'
  )
  expect(view.container.querySelector('.tool-detail')?.textContent).not.toContain('target')
  expect(view.container.textContent).toContain('answer')
  useMoly.setState({ state: { ...state, sessions: [{ ...state.sessions[0], name: 'Renamed' }] } })
  view.rerender(createElement(ToolRow, { details, result: 'answer' }))
  expect(view.container.textContent).toContain('Read session Renamed · molylab')
  expect(view.container.querySelector('.tool-detail')?.textContent).toContain(
    'SessionRenamed · molylab'
  )
  await click(toggle)
  expect(view.container.querySelector('.tool-detail')).toBeNull()
})

it.each(['```\ntimed out\n```', ''])(
  'shows a real failure reason and folds identical failures: %s',
  (output) => {
    const failure = {
      ...step('bad', 'failed'),
      toolName: 'mcp__chrome__take_screenshot',
      input: { page: 1 },
      output
    }
    const content = threadConverter()([
      failure,
      { ...failure, id: 'again' },
      { ...failure, id: 'different', input: { page: 2 } }
    ])[0].content
    expect(content).toMatchObject([
      { args: { count: 2, durationMs: 160000 } },
      { args: { input: { page: 2 } } }
    ])
    const view = render(
      createElement(ToolRow, {
        details: { ...failure, count: 2, durationMs: 160000 },
        result: output
      })
    )
    expect(view.container.textContent).toContain(output ? '· timed out' : '· failed')
    expect(view.container.textContent).toContain('×2 · 2m 40s')
    expect(view.container.textContent).not.toContain('```')
  }
)

it.each(['mcp__molylab__wait_for_session', 'Bash'])(
  'shows the interruption reason once on %s',
  (toolName) => {
    const view = render(
      createElement(ToolRow, {
        details: {
          title: 'wait',
          toolName,
          input: { id: 'target' },
          status: 'interrupted'
        },
        result: 'Interrupted'
      })
    )
    expect(view.container.textContent?.match(/Interrupted/g)).toHaveLength(1)
    expect(view.container.querySelector('button')?.getAttribute('aria-expanded')).toBe('false')
  }
)

it('opens the last call of a folded failure group with its complete error', async () => {
  const failure = {
    ...step('first', 'failed'),
    toolName: 'mcp__molylab__read_session',
    input: { id: 'target' },
    output: '```\ntimed out\nfirst attempt\n```'
  }
  const error = '```\ntimed out\n' + 'last attempt\n'.repeat(100) + '```'
  const state = defaultState()
  state.tasks = [taskOf('task')]
  state.sessions = [sessionOf('s', { taskId: 'task', status: 'idle' })]
  useMoly.setState({
    chats: { s: [failure, { ...failure, id: 'last', output: error }] }
  })
  const view = render(createElement(ChatView, { state, sessionId: 's' }))
  const toggle = button(view.container, 'Read session target · timed out×2 · 2m 40s')
  await click(toggle)
  const panel = view.container.querySelector('.tool-detail')
  expect(panel?.textContent).toContain('Last call of 2')
  expect(panel?.textContent).toContain(error)
  expect(panel?.textContent).not.toContain('first attempt')
  expect(panel?.textContent).toContain('mcp__molylab__read_session')
})

it('shows encoded tool arguments as labelled fields and preserves structured results', async () => {
  const view = render(
    createElement(ToolRow, {
      details: {
        ...step('lookup'),
        input: { arguments: JSON.stringify({ issue: 'ENG-722', include_comments: true }) }
      },
      result: { title: 'Tool rows', lines: [1, 2] }
    })
  )
  const toggle = view.container.querySelector('button')
  if (!toggle) throw new Error('Missing tool toggle')
  await click(toggle)
  const panel = view.container.querySelector('.tool-detail')
  expect(panel?.textContent).toContain('IssueENG-722')
  expect(panel?.textContent).toContain('Include commentstrue')
  expect(panel?.textContent).toContain(
    JSON.stringify({ title: 'Tool rows', lines: [1, 2] }, null, 2)
  )
})

it('opens image thumbnails without toggling the tool details', async () => {
  const view = render(
    createElement(ToolSteps, {
      steps: [{ ...step('screenshot'), images: ['data:image/png;base64,aA=='] }]
    })
  )
  await click(button(view.container, '1 step · 1m 20s'))
  const toggle = button(view.container, 'screenshotscreenshot output1m 20s')
  await click(button(view.container, 'Open image'))
  expect(view.container.querySelector('dialog')?.open).toBe(true)
  expect(toggle.getAttribute('aria-expanded')).toBe('false')
  expect(view.container.querySelector('.tool-detail')).toBeNull()
})

it('keeps only the last folded failure image with the last call details', () => {
  const failure = {
    ...step('first', 'failed'),
    input: {},
    content: [
      {
        type: 'content' as const,
        content: { type: 'image' as const, mimeType: 'image/png', data: 'YQ==' }
      }
    ],
    output: 'timed out'
  }
  const parts = threadConverter()([
    failure,
    {
      ...failure,
      id: 'last',
      content: [
        { type: 'content', content: { type: 'image', mimeType: 'image/png', data: 'Yg==' } }
      ]
    }
  ])[0].content
  expect(parts).toHaveLength(2)
  expect(parts[1]).toEqual({ type: 'image', image: 'data:image/png;base64,Yg==' })
})

it.each([
  [
    {
      content: [
        { type: 'text', text: 'timed out\nConnection closed' },
        { type: 'text', text: 'Retry later' }
      ],
      isError: true
    },
    'timed out\nConnection closed\nRetry later'
  ],
  [{ message: 'Connection closed\nRetry later' }, 'Connection closed\nRetry later'],
  [{ error: 'denied' }, JSON.stringify({ error: 'denied' }, null, 2)],
  [
    { code: 500, detail: 'Service unavailable' },
    JSON.stringify({ code: 500, detail: 'Service unavailable' }, null, 2)
  ],
  [undefined, 'failed']
])('shows the full structured error text in the opened panel', async (result, expected) => {
  const view = render(
    createElement(ToolRow, {
      details: { ...step('bad', 'failed'), toolName: 'mcp__chrome__take_screenshot' },
      result
    })
  )
  const toggle = view.container.querySelector('button')
  if (!toggle) throw new Error('Missing tool toggle')
  await click(toggle)
  const panel = view.container.querySelector('.tool-detail')
  expect(panel?.querySelector('pre')?.textContent).toBe('')
  expect(panel?.querySelectorAll('pre')[1]?.textContent).toBe(expected)
  expect(panel?.textContent).not.toContain('isError')
})
it.each(['mcp__molylab__moly_read', 'mcp.molylab.moly_run', 'molylab__moly_read'])(
  'shows script commands beneath the description and hides JavaScript for %s',
  async (toolName) => {
    const view = render(
      createElement(ToolRow, {
        details: {
          title: 'Count open tickets',
          toolName,
          status: 'completed',
          input: {
            description: 'Count open tickets',
            code: 'return await moly.json("overview", {})'
          }
        },
        result: '3\nMoly commands called: overview'
      })
    )
    const toggle = view.container.querySelector('button')
    expect(toggle?.textContent).toContain('Count open tickets')
    expect(toggle?.querySelector('.block')?.textContent).toBe('Commands: overview')
    if (!toggle) throw new Error('Missing disclosure')
    await click(toggle)
    expect(view.container.textContent).not.toContain('return await')
    expect(view.container.textContent).not.toContain('Input')
    expect(view.container.textContent).toContain('3')
  }
)
