// @vitest-environment jsdom
import '../fixtures/dom'
import { fromThreadMessageLike } from '@assistant-ui/react'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { ChatView } from '../../src/renderer/src/components/ChatView'
import { defaultState } from '../../src/main/store'
import { sessionOf, taskOf } from '../fixtures/session'
import { expect, it } from 'vitest'
import type { ChatItem } from '../../src/shared/types'
import { MISSING_TOOL_RESULT, threadConverter } from '../../src/renderer/src/chat-thread'
import { en } from '../../src/renderer/src/strings/en'
import { t } from '../../src/renderer/src/strings/t'
import { MAX_IMAGE_BYTES } from '../../src/shared/prompt-images'

function text(value: string): { type: 'text'; text: string } {
  return { type: 'text', text: value }
}

it('gives each turn user and assistant messages whose parts follow item order', () => {
  const items: ChatItem[] = [
    { kind: 'user', id: 'u1', turnId: 't1', content: [text('hi')] },
    { kind: 'thought', id: 'th', turnId: 't1', content: [text('Thinking it over')] },
    {
      kind: 'agent',
      id: 'a1',
      turnId: 't1',
      content: [text('Reading'), { type: 'image', mimeType: 'image/png', data: 'AAAA' }]
    },
    {
      kind: 'tool',
      id: 'tool',
      turnId: 't1',
      title: 'Read file',
      toolName: 'Read',
      status: 'failed',
      startedAt: '2026-11-08T12:00:00Z',
      content: [{ type: 'content', content: text('tool output') }],
      output: 'raw output'
    },
    {
      kind: 'agent',
      id: 'a2',
      turnId: 't1',
      content: [
        {
          type: 'resource',
          resource: { uri: 'file:///notes.txt', mimeType: 'text/plain', text: 'notes' }
        }
      ]
    },
    { kind: 'turn-end', id: 'e1', turnId: 't1', stopReason: 'end_turn' },
    { kind: 'notice', id: 'n1', turnId: null, text: 'Agent restarted' },
    { kind: 'user', id: 'u2', turnId: 't2', content: [text('next')] }
  ]

  expect(threadConverter()(items)).toEqual([
    { id: 't1:user', role: 'user', content: [text('hi')] },
    {
      id: 't1:agent',
      role: 'assistant',
      content: [
        { type: 'reasoning', text: 'Thinking it over' },
        text('Reading'),
        { type: 'image', image: 'data:image/png;base64,AAAA' },
        {
          type: 'tool-call',
          toolCallId: 'tool',
          toolName: 'Read',
          args: {
            title: 'Read file',
            status: 'failed',
            toolName: 'Read',
            startedAt: '2026-11-08T12:00:00Z',
            completedAt: undefined,
            input: undefined
          },
          result: 'tool output\nraw output',
          isError: true
        },
        { type: 'file', filename: 'file:///notes.txt', mimeType: 'text/plain', data: 'notes' }
      ],
      metadata: { custom: expect.objectContaining({ startedAt: '2026-11-08T12:00:00Z' }) }
    },
    { id: 'n1', role: 'system', content: [text('Agent restarted')] },
    { id: 't2:user', role: 'user', content: [text('next')] }
  ])
})

it('keeps steering messages between the assistant output before and after injection', () => {
  expect(
    threadConverter()([
      { kind: 'user', id: 'original', turnId: 'turn', content: [text('Start')] },
      { kind: 'agent', id: 'first', turnId: 'turn', content: [text('Before')] },
      { kind: 'user', id: 'steer', turnId: 'turn', content: [text('Adjust')] },
      { kind: 'agent', id: 'second', turnId: 'turn', content: [text('After')] }
    ]).map(({ role, content }) => ({ role, content }))
  ).toEqual([
    { role: 'user', content: [text('Start')] },
    { role: 'assistant', content: [text('Before')] },
    { role: 'user', content: [text('Adjust')] },
    { role: 'assistant', content: [text('After')] }
  ])
})

it('returns the same message object for every message whose items did not change', () => {
  const convert = threadConverter()
  const items: ChatItem[] = [
    { kind: 'user', id: 'u1', turnId: 't1', content: [text('hi')] },
    { kind: 'agent', id: 'a1', turnId: 't1', content: [text('Done')] },
    { kind: 'notice', id: 'n1', turnId: null, text: 'Agent restarted' },
    { kind: 'user', id: 'u2', turnId: 't2', content: [text('next')] },
    { kind: 'agent', id: 'a2', turnId: 't2', content: [text('Work')] }
  ]
  const before = convert(items)
  const streamed = items.with(-1, {
    kind: 'agent',
    id: 'a2',
    turnId: 't2',
    content: [text('Working')]
  })
  const after = convert(streamed)

  expect(after).toEqual(threadConverter()(streamed))
  expect(after.slice(0, -1).every((message, index) => message === before[index])).toBe(true)
  expect(after.at(-1)).not.toBe(before.at(-1))
})

it('reuses finished tool parts when the assistant continues streaming in the same turn', () => {
  const convert = threadConverter()
  const items: ChatItem[] = [
    {
      kind: 'tool',
      id: 'tool',
      turnId: 'turn',
      title: 'Read file',
      toolName: 'Read',
      status: 'completed',
      startedAt: '2026-11-08T12:00:00Z',
      content: [],
      output: 'done'
    },
    { kind: 'agent', id: 'agent', turnId: 'turn', content: [text('Work')] }
  ]
  const before = convert(items).at(-1)
  const after = convert(
    items.with(-1, {
      kind: 'agent',
      id: 'agent',
      turnId: 'turn',
      content: [text('Working')]
    })
  ).at(-1)

  expect(after).not.toBe(before)
  if (
    !before ||
    !after ||
    typeof before.content === 'string' ||
    typeof after.content === 'string'
  ) {
    throw new Error('Expected message content parts')
  }
  expect(before.content[0]).toMatchObject({ type: 'tool-call', toolCallId: 'tool' })
  expect(after.content[0]).toBe(before.content[0])
})

it('does not regroup completed history when streaming or appending to a later turn', () => {
  let reads = 0
  const completed: ChatItem = {
    get kind() {
      reads++
      return 'agent' as const
    },
    id: 'old',
    turnId: 'old-turn',
    content: [text('Finished')]
  }
  const convert = threadConverter()
  const items: ChatItem[] = [
    completed,
    { kind: 'turn-end', id: 'end', turnId: 'old-turn', stopReason: 'end_turn' },
    { kind: 'agent', id: 'live', turnId: 'new-turn', content: [text('Start')] }
  ]
  const before = convert(items)
  reads = 0
  const streamed = items.with(-1, {
    kind: 'agent',
    id: 'live',
    turnId: 'new-turn',
    content: [text('Start done')]
  })
  const after = convert(streamed)
  expect(reads).toBe(0)
  expect(after[0]).toBe(before[0])
  const appended = [
    ...streamed,
    { kind: 'notice' as const, id: 'notice', turnId: null, text: 'Notice' }
  ]
  expect(convert(appended)[0]).toBe(before[0])
  expect(reads).toBe(0)
  expect(convert(appended)).toEqual(threadConverter()(appended))
})

it('rebuilds grouping for a replaced or shortened transcript', () => {
  const convert = threadConverter()
  const original: ChatItem[] = [
    { kind: 'user', id: 'u', turnId: 'turn', content: [text('Hi')] },
    { kind: 'agent', id: 'a', turnId: 'turn', content: [text('Hello')] }
  ]
  convert(original)
  const replaced: ChatItem[] = [
    { kind: 'notice', id: 'n', turnId: null, text: 'Reloaded' },
    ...original
  ]
  expect(convert(replaced)).toEqual(threadConverter()(replaced))
  expect(convert(original.slice(1))).toEqual(threadConverter()(original.slice(1)))
  expect(convert([])).toEqual([])
})

it('preserves app prompt origins on user messages', () => {
  const messages = threadConverter()([
    {
      kind: 'user',
      id: 'compact',
      turnId: 'first',
      origin: 'compact',
      content: [text('handover')]
    },
    {
      kind: 'user',
      id: 'continue',
      turnId: 'second',
      origin: 'continue',
      content: [text('continue')]
    }
  ])
  expect(messages.map((message) => message.metadata?.custom?.origin)).toEqual([
    'compact',
    'continue'
  ])
})

it('marks the strip’s question so the chat can show which task it asked about', () => {
  const asked = en.prompts.askBackground.replace('{name}', 'Run e2e suite')
  const messages = threadConverter()([
    { kind: 'user', id: 'ask', turnId: 'first', content: [text(asked)] },
    { kind: 'user', id: 'plain', turnId: 'second', content: [text('What is Run e2e suite?')] }
  ])
  expect(messages.map((message) => message.metadata?.custom?.askedAbout)).toEqual([
    'Run e2e suite',
    undefined
  ])
})

it('carries the images note of an answer into its message', () => {
  const messages = threadConverter()([
    {
      kind: 'user',
      id: 'answer',
      turnId: 'turn',
      content: [text('Yes, file it')],
      answerImages: { count: 2, queuedEntryId: 'entry' }
    },
    { kind: 'user', id: 'plain', turnId: 'next', content: [text('Thanks')] }
  ])
  expect(messages.map((message) => message.metadata?.custom?.answerImages)).toEqual([
    { count: 2, queuedEntryId: 'entry' },
    undefined
  ])
})

it('renders inter-session messages as notices rather than human prompts', () => {
  const messages = threadConverter()([
    {
      kind: 'user',
      id: 'u',
      turnId: 't',
      origin: 'message',
      content: [text('[Message from another session: Reviewer]\nReview complete.')]
    }
  ])
  expect(messages[0].role).toBe('system')
  expect(JSON.stringify(messages)).toContain('Reviewer')
})

it('joins Moly’s own messages delivered together into the one text a notice may carry', () => {
  const messages = threadConverter()([
    {
      kind: 'user',
      id: 'u',
      turnId: 't',
      origin: 'message',
      content: [text('Fix the first remark.'), text('Fix the second remark.')]
    }
  ])
  const notice = fromThreadMessageLike(messages[0], 'u', { type: 'complete', reason: 'stop' })
  expect(notice.role).toBe('system')
  expect(notice.content).toEqual([text('Fix the first remark.\n\nFix the second remark.')])
})

it('a removing session chat shows its unfinished state instead of the composer or compact action', () => {
  const state = defaultState()
  state.tasks = [taskOf('task')]
  state.sessions = [
    sessionOf('s', {
      taskId: 'task',
      removing: true,
      status: 'error',
      context: { used: 80, size: 100 }
    })
  ]
  const html = renderToStaticMarkup(createElement(ChatView, { state, sessionId: 's' }))
  expect(html).toContain('Removal did not finish. Remove it again.')
  expect(html).not.toContain('textarea')
  expect(html).not.toContain('Smart compact')
})

function toolItem(overrides: Partial<Extract<ChatItem, { kind: 'tool' }>>): ChatItem {
  return {
    kind: 'tool',
    id: 'shot',
    turnId: 't1',
    title: 'take_screenshot',
    toolName: null,
    status: 'completed',
    startedAt: '2026-11-12T12:00:00Z',
    content: [],
    ...overrides
  }
}

function convertTool(item: ChatItem): unknown[] {
  return threadConverter()([item])[0].content as unknown[]
}

it('an operator message with chips reads as one text followed by its images', () => {
  const image = { type: 'image' as const, mimeType: 'image/png', data: 'AAAA' }
  const items: ChatItem[] = [
    {
      kind: 'user',
      id: 'u1',
      turnId: 't1',
      content: [text('see '), text('[Image #1]'), image, text(' now')]
    },
    { kind: 'user', id: 'u2', turnId: 't2', content: [image, text('look')] }
  ]
  expect(threadConverter()(items)).toEqual([
    {
      id: 't1:user',
      role: 'user',
      content: [text('see [Image #1] now'), { type: 'image', image: 'data:image/png;base64,AAAA' }]
    },
    {
      id: 't2:user',
      role: 'user',
      content: [{ type: 'image', image: 'data:image/png;base64,AAAA' }, text('look')]
    }
  ])
})

it('keeps an ACP image in the folded tool for expansion', () => {
  const content = convertTool(
    toolItem({
      content: [
        { type: 'content', content: text('Took a screenshot') },
        { type: 'content', content: { type: 'image', mimeType: 'image/png', data: 'AAAA' } }
      ]
    })
  )
  expect(content).toMatchObject([
    {
      type: 'tool-call',
      args: { steps: [{ output: 'Took a screenshot', images: ['data:image/png;base64,AAAA'] }] }
    }
  ])
})

it('shows an image inside the JSON a tool returns as text, never as base64 text', () => {
  const items = [text('Took a screenshot'), { type: 'image', data: 'AAAA', mimeType: 'image/png' }]
  for (const json of [
    JSON.stringify({ content: items }),
    JSON.stringify({ result: { content: items }, error: null }),
    JSON.stringify(items)
  ]) {
    for (const item of [
      toolItem({ output: json }),
      toolItem({ content: [{ type: 'content', content: text(json) }] })
    ]) {
      const content = convertTool(item)
      expect(content).toMatchObject([
        {
          type: 'tool-call',
          args: { steps: [{ output: 'Took a screenshot', images: ['data:image/png;base64,AAAA'] }] }
        }
      ])
      expect(JSON.stringify(content)).not.toContain('"AAAA"')
    }
  }
})

it('says "1 image" in the result of a tool that returned only an image', () => {
  const image = { type: 'image', mimeType: 'image/png', data: 'AAAA' } as const
  const content = convertTool(
    toolItem({
      content: [
        { type: 'content', content: image },
        { type: 'content', content: image }
      ]
    })
  )
  expect(content[0]).toMatchObject({ type: 'tool-call', args: { steps: [{ output: '2 images' }] } })
  expect(
    convertTool(toolItem({ content: [{ type: 'content', content: image }] }))[0]
  ).toMatchObject({ args: { steps: [{ output: '1 image' }] } })
})

it('drops tool images over the size cap or of an unsupported type without printing them', () => {
  const big = 'A'.repeat(Math.ceil(MAX_IMAGE_BYTES / 3) * 4 + 4)
  const json = JSON.stringify([
    { type: 'image', data: big, mimeType: 'image/png' },
    { type: 'image', data: 'AAAA', mimeType: 'image/bmp' }
  ])
  const content = convertTool(toolItem({ output: json }))
  expect(content).toHaveLength(1)
  expect(content[0]).toMatchObject({
    type: 'tool-call',
    args: { steps: [{ output: '2 not shown (unsupported type or too large)' }] }
  })
})

it('shows a finished Higgsfield image in the feed after its closed steps, not only inside them', () => {
  const url = 'https://cdn.higgsfield.ai/result.png'
  const output = JSON.stringify({ jobs: [{ status: 'completed', type: 'image', result_url: url }] })
  const content = convertTool(
    toolItem({
      title: 'jobs_wait',
      output,
      content: [
        { type: 'content', content: text(output) },
        { type: 'content', content: { type: 'image', mimeType: 'image/png', data: 'AAAA' } }
      ],
      media: [{ kind: 'image', url }]
    })
  )
  expect(content).toMatchObject([
    { type: 'tool-call', args: { steps: [{ title: 'jobs_wait', images: [] }] } },
    { type: 'data-media', data: { kind: 'image', url } }
  ])
})

it('shows finished Higgsfield video and audio in the feed in result order', () => {
  const video = { kind: 'video' as const, url: 'https://d8j0ntlcm91z4.cloudfront.net/clip.mp4' }
  const audio = { kind: 'audio' as const, url: 'https://cdn.higgsfield.ai/voice.mp3' }
  expect(convertTool(toolItem({ output: '1 job finished', media: [video, audio] }))).toMatchObject([
    { type: 'tool-call' },
    { type: 'data-media', data: video },
    { type: 'data-media', data: audio }
  ])
})

it('shows a result that several steps report once', () => {
  const media = [{ kind: 'video' as const, url: 'https://cdn.higgsfield.ai/clip.mp4' }]
  const content = threadConverter()([
    toolItem({ id: 'wait', media }),
    toolItem({ id: 'show', media })
  ])[0].content
  expect(content).toMatchObject([
    { type: 'tool-call', args: { steps: [{ id: 'wait' }, { id: 'show' }] } },
    { type: 'data-media', data: media[0] }
  ])
  expect(content).toHaveLength(2)
})

it('keeps the output of a tool whose JSON holds no image', () => {
  const content = convertTool(toolItem({ output: '{"ok":true}' }))
  expect(content).toMatchObject([
    { type: 'tool-call', args: { steps: [{ output: '{"ok":true}' }] } }
  ])
})

it('carries the latest reply time and updates duration when the turn finishes', () => {
  const convert = threadConverter()
  const reply: ChatItem = {
    kind: 'agent',
    id: 'a',
    turnId: 't',
    content: [text('reply')],
    createdAt: '2026-11-15T10:32:00.000Z'
  }
  expect(convert([reply])[0].metadata?.custom).toMatchObject({ createdAt: reply.createdAt })
  expect(convert([{ ...reply, durationMs: 72_000 }])[0].metadata?.custom).toMatchObject({
    createdAt: reply.createdAt,
    durationMs: 72_000
  })
})

it('carries when a prompt was sent and when its reply began: its earliest thought, tool call or text', () => {
  const messages = threadConverter()([
    {
      kind: 'user',
      id: 'ask',
      turnId: 't',
      content: [text('Add a goal')],
      createdAt: '2026-11-15T10:30:58.000Z'
    },
    {
      kind: 'thought',
      id: 'think',
      turnId: 't',
      content: [text('Reading the goal')],
      createdAt: '2026-11-15T10:31:01.000Z'
    },
    {
      kind: 'tool',
      id: 'call',
      turnId: 't',
      title: 'add_goal',
      toolName: null,
      status: 'completed',
      startedAt: '2026-11-15T10:31:10.000Z',
      content: []
    },
    {
      kind: 'agent',
      id: 'a',
      turnId: 't',
      content: [text('Done')],
      createdAt: '2026-11-15T10:31:05.000Z'
    }
  ])
  expect(messages.map((message) => message.metadata?.custom?.startedAt)).toEqual([
    '2026-11-15T10:30:58.000Z',
    '2026-11-15T10:31:01.000Z'
  ])
})

it('carries the stored continue reason and reads a saved restart prompt without one as a restart', () => {
  const restart = `${t('prompts.restartNotice')}\n${t('prompts.restartStoppedWork', { tasks: '- dev — npm run dev' })}\n${t('prompts.continue')}`
  const continued = (id: string, body: string, reason?: 'switch'): ChatItem => ({
    kind: 'user',
    id,
    turnId: id,
    origin: 'continue',
    ...(reason ? { reason } : {}),
    content: [text(body)]
  })
  const messages = threadConverter()([
    continued('saved', restart),
    continued('switched', t('prompts.continue'), 'switch'),
    continued('plain', t('prompts.continue'))
  ])
  expect(messages.map((message) => message.metadata?.custom?.reason)).toEqual([
    'restart',
    'switch',
    undefined
  ])
})

it('carries the stopped-task notice text alongside its tasks, including updates', () => {
  const convert = threadConverter()
  const notice: ChatItem = {
    kind: 'notice',
    id: 'stop',
    turnId: null,
    text: 'One stopped task',
    tasks: ['dev']
  }
  expect(convert([notice])[0].metadata?.custom).toMatchObject({
    noticeText: notice.text,
    stoppedTasks: notice.tasks
  })
  const updated = { ...notice, text: 'Two stopped tasks', tasks: ['dev', 'logs'] }
  expect(convert([updated])[0].metadata?.custom).toMatchObject({
    noticeText: updated.text,
    stoppedTasks: updated.tasks
  })
})

function failedWait(
  id: string,
  overrides: Partial<Extract<ChatItem, { kind: 'tool' }>> = {}
): ChatItem {
  return toolItem({
    id,
    title: 'wait_for_session',
    toolName: 'mcp__molylab__wait_for_session',
    status: 'failed',
    input: { id: 'orchestrator' },
    startedAt: '2026-11-12T12:00:00Z',
    completedAt: '2026-11-12T12:01:00Z',
    output: '```\ntimed out\n```',
    ...overrides
  })
}

it('grows a live failure row with a stable id and summed call times, caching unchanged groups', () => {
  const convert = threadConverter()
  const first = failedWait('wait1')
  const second = failedWait('wait2', { output: 'timed out\nRetry detail' })
  const third = failedWait('wait3')
  expect(convert([first])[0].content).toHaveLength(1)
  const content = convert([first, second, third])[0].content
  expect(content).toHaveLength(1)
  expect(content[0]).toMatchObject({
    toolCallId: 'wait1',
    args: { count: 3, durationMs: 180000 },
    result: '```\ntimed out\n```'
  })
  const withReply = convert([
    first,
    second,
    third,
    { kind: 'agent', id: 'reply', turnId: 't1', content: [text('Retrying')] }
  ])[0].content
  expect(withReply[0]).toBe(content[0])
})

it('updates a folded row when a running retry fails and when its result changes', () => {
  const convert = threadConverter()
  const first = failedWait('wait1')
  const running = failedWait('wait2', {
    status: 'in_progress',
    output: undefined,
    completedAt: undefined
  })
  expect(convert([first, running])[0].content).toHaveLength(2)
  const second = failedWait('wait2')
  expect(convert([first, second])[0].content).toMatchObject([
    { args: { count: 2, durationMs: 120000 } }
  ])
  expect(
    convert([first, failedWait('wait2', { output: 'permission denied' })])[0].content
  ).toHaveLength(2)
})

it('does not fold across messages, thoughts, turn ends or interrupted calls', () => {
  const first = failedWait('wait1')
  const last = failedWait('wait3')
  for (const barrier of [
    { kind: 'agent', id: 'reply', turnId: 't1', content: [text('Retrying')] } as ChatItem,
    { kind: 'thought', id: 'thought', turnId: 't1', content: [text('Retrying')] } as ChatItem,
    { kind: 'turn-end', id: 'end', turnId: 't1', stopReason: 'end_turn' } as ChatItem,
    failedWait('interrupted', {
      content: [{ type: 'content', content: text(MISSING_TOOL_RESULT) }],
      output: undefined
    })
  ]) {
    const content = threadConverter()([first, barrier, last])[0].content
    expect(content[0]).toMatchObject({ toolCallId: 'wait1' })
    expect(content.at(-1)).toMatchObject({ toolCallId: 'wait3' })
  }
  expect(threadConverter()([first, failedWait('wait2', { turnId: 't2' })])).toHaveLength(2)
})

it('omits a folded total when a call has no valid timing', () => {
  const content = threadConverter()([
    failedWait('wait1'),
    failedWait('wait2', { startedAt: 'invalid' })
  ])[0].content
  expect(content).toMatchObject([{ args: { count: 2, durationMs: undefined } }])
})

it('retains each folded failure diagnostic and attachment', () => {
  const first = failedWait('wait1', {
    output: 'timed out\nFirst diagnostic',
    content: [{ type: 'content', content: { type: 'image', mimeType: 'image/png', data: 'AAAA' } }]
  })
  const last = failedWait('wait2', {
    output: 'timed out\nSecond diagnostic',
    media: [{ kind: 'video', url: 'https://cdn.higgsfield.ai/retry.mp4' }]
  })
  const calls = [first, last]
  const saved = structuredClone(calls)
  const content = threadConverter()(calls)[0].content
  expect(content).toMatchObject([
    { args: { count: 2 }, result: 'timed out\nSecond diagnostic' },
    { type: 'data-media', data: { url: 'https://cdn.higgsfield.ai/retry.mp4' } }
  ])
  expect(content).toHaveLength(2)
  expect(calls).toEqual(saved)
})
