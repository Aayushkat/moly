import { expect, it } from 'vitest'
import { outputTail, TOOL_OUTPUT_LIMIT } from '../../src/shared/tool-output'
import { BackgroundActivity, PROGRESS_TEXT_LIMIT } from '../../src/main/agents/background-activity'

it.each(['completed', 'failed', 'stopped', 'cancelled', 'disconnected'])(
  '%s tasks and helpers leave the published list',
  (state) => {
    const activity = new BackgroundActivity()
    activity.apply(
      {
        sessionId: 'root',
        update: {
          sessionUpdate: 'subagent_spawned',
          subagentSessionId: 'helper',
          capabilities: {}
        }
      },
      'root',
      null
    )
    activity.apply(
      {
        sessionId: 'helper',
        update: {
          sessionUpdate: 'async_task_spawned',
          asyncTaskId: 'task',
          taskType: 'shell',
          canStop: true
        }
      },
      'root',
      null
    )
    expect(activity.items()).toHaveLength(2)
    activity.apply(
      {
        sessionId: 'root',
        update: {
          sessionUpdate: 'subagent_state_update',
          subagentSessionId: 'helper',
          state
        }
      },
      'root',
      null
    )
    expect(activity.items().map(({ id }) => id)).toEqual(['task'])
    activity.apply(
      {
        sessionId: 'helper',
        update: {
          sessionUpdate: 'async_task_state_update',
          asyncTaskId: 'task',
          state
        }
      },
      'root',
      null
    )
    expect(activity.items()).toEqual([])
  }
)

it('distinguishes a root turn from interruptible helper work and ordinary tasks', () => {
  const activity = new BackgroundActivity()
  activity.apply(
    {
      sessionId: 'root',
      update: { sessionUpdate: 'async_task_spawned', asyncTaskId: 'shell', taskType: 'shell' }
    },
    'root',
    null
  )
  expect(activity.live).toBe(true)
  expect(activity.interruptible).toBe(false)
  expect(activity.rootTurnActive('root')).toBe(false)
  activity.apply(
    {
      sessionId: 'root',
      update: { sessionUpdate: 'subagent_spawned', subagentSessionId: 'helper', capabilities: {} }
    },
    'root',
    null
  )
  expect(activity.interruptible).toBe(true)
  expect(activity.rootTurnActive('root')).toBe(false)
  activity.apply(
    {
      sessionId: 'helper',
      update: { sessionUpdate: 'async_task_spawned', asyncTaskId: 'helper-turn', taskType: 'turn' }
    },
    'root',
    null
  )
  expect(activity.rootTurnActive('root')).toBe(false)
  activity.apply(
    {
      sessionId: 'root',
      update: { sessionUpdate: 'async_task_spawned', asyncTaskId: 'root-turn', taskType: 'turn' }
    },
    'root',
    null
  )
  expect(activity.rootTurnActive('root')).toBe(true)
  activity.disconnect()
  expect(activity.interruptible).toBe(false)
  expect(activity.rootTurnActive('root')).toBe(false)
})

it.each(['root', 'helper'] as const)(
  'resolves shell commands from %s tool updates during replay',
  (owner) => {
    const activity = new BackgroundActivity()
    if (owner === 'helper')
      activity.apply(
        {
          sessionId: 'root',
          update: {
            sessionUpdate: 'subagent_spawned',
            subagentSessionId: 'helper',
            name: 'Research'
          }
        },
        'root',
        null
      )
    const update = {
      sessionUpdate: 'tool_call_update' as const,
      toolCallId: 'tool',
      rawInput: { command: 'npm run checks' }
    }
    if (owner === 'helper') activity.applyHelperUpdate(owner, update)
    else activity.noteToolCall(update)
    activity.apply(
      {
        sessionId: owner,
        update: {
          sessionUpdate: 'async_task_spawned',
          asyncTaskId: 'shell',
          taskType: 'shell',
          toolCallId: 'tool',
          description: 'fallback'
        }
      },
      'root',
      null
    )
    expect(activity.items().find(({ id }) => id === 'shell')).toMatchObject({
      command: 'npm run checks',
      startedAt: null
    })
  }
)

it.each([undefined, '', 'fallback'])(
  'uses a shell description only when present (%s)',
  (description) => {
    const activity = new BackgroundActivity()
    activity.noteToolCall({
      sessionUpdate: 'tool_call',
      toolCallId: 'tool',
      title: 'Bash',
      rawInput: { command: '' }
    })
    activity.apply(
      {
        sessionId: 'root',
        update: {
          sessionUpdate: 'async_task_spawned',
          asyncTaskId: 'shell',
          taskType: 'shell',
          toolCallId: 'tool',
          name: 'Monitor',
          description
        }
      },
      'root',
      null
    )
    const item = activity.items()[0]
    if (description) expect(item.command).toBe(description)
    else expect(item).not.toHaveProperty('command')
  }
)

const root = 'root'

function spawn(activity: BackgroundActivity, extra: object = {}): void {
  activity.apply(
    {
      sessionId: root,
      update: {
        sessionUpdate: 'async_task_spawned',
        asyncTaskId: 'task',
        taskType: 'shell',
        toolCallId: 'call',
        ...extra
      }
    },
    root,
    null
  )
}

function stream(activity: BackgroundActivity, meta: Record<string, unknown>): boolean {
  return activity.noteToolCall({
    sessionUpdate: 'tool_call_update',
    toolCallId: 'call',
    _meta: meta
  })
}

it('a task whose agent reports an output file reads from that file, and the path stays out of the row', () => {
  const activity = new BackgroundActivity()
  spawn(activity)
  expect(activity.items()[0].hasOutput).toBeUndefined()
  expect(activity.outputOf('task')).toBeUndefined()
  activity.apply(
    {
      sessionId: root,
      update: {
        sessionUpdate: 'async_task_progress',
        asyncTaskId: 'task',
        outputFilePath: '/tmp/out'
      }
    },
    root,
    null
  )
  expect(activity.items()[0].hasOutput).toBe(true)
  expect(JSON.stringify(activity.items())).not.toContain('/tmp/out')
  expect(activity.outputOf('task')).toEqual({ file: '/tmp/out' })
  expect(activity.outputOf('other')).toBeUndefined()
})

it('a task takes the output streamed on its tool call, including what came before it was known', () => {
  const activity = new BackgroundActivity()
  expect(stream(activity, { terminal_output_delta: { data: 'one\n' } })).toBe(false)
  spawn(activity)
  expect(activity.items()[0].hasOutput).toBe(true)
  expect(stream(activity, { terminal_output_delta: { data: 'two\n' } })).toBe(false)
  expect(activity.outputOf('task')).toEqual({ text: 'one\ntwo\n' })
  stream(activity, { terminal_output: { data: 'replaced' } })
  expect(activity.outputOf('task')).toEqual({ text: 'replaced' })
})

it('a task gains output when the first stream arrives, and keeps only the tail', () => {
  const activity = new BackgroundActivity()
  spawn(activity)
  expect(activity.items()[0].hasOutput).toBeUndefined()
  expect(stream(activity, { terminal_output_delta: { data: 'x'.repeat(TOOL_OUTPUT_LIMIT) } })).toBe(
    true
  )
  stream(activity, { terminal_output_delta: { data: 'end' } })
  const source = activity.outputOf('task')
  expect(source).toEqual({ text: outputTail('x'.repeat(TOOL_OUTPUT_LIMIT) + 'end') })
  const full = 'old\n' + 'line\n'.repeat(20_000)
  stream(activity, { terminal_output: { data: full } })
  expect(activity.outputOf('task')).toEqual({ text: outputTail(full) })
  expect(source && 'text' in source && source.text.endsWith('xend')).toBe(true)
})

it('output of tool calls that never become tasks does not pile up, and a task releases its own', () => {
  const activity = new BackgroundActivity()
  spawn(activity)
  stream(activity, { terminal_output_delta: { data: 'kept' } })
  for (let index = 0; index < 40; index++)
    activity.noteToolCall({
      sessionUpdate: 'tool_call_update',
      toolCallId: `other-${index}`,
      _meta: { terminal_output_delta: { data: 'x' } }
    })
  expect(activity.outputOf('task')).toEqual({ text: 'kept' })
  activity.apply(
    {
      sessionId: root,
      update: { sessionUpdate: 'async_task_state_update', asyncTaskId: 'task', state: 'completed' }
    },
    root,
    null
  )
  expect(activity.outputOf('task')).toBeUndefined()
})

function progress(activity: BackgroundActivity, update: Record<string, unknown>): void {
  activity.apply(
    {
      sessionId: 'root',
      update: { sessionUpdate: 'async_task_progress', asyncTaskId: 'task', ...update }
    },
    'root',
    null
  )
}

it('keeps the latest progress the agent reported, field by field, and never renames the task', () => {
  const activity = new BackgroundActivity()
  spawn(activity, { name: 'build-ticket' })
  expect(activity.items()[0].progress).toBeUndefined()
  progress(activity, { description: 'Reviewing the diff', lastToolName: 'Bash' })
  progress(activity, { summary: 'Checked 3 of 5 files' })
  progress(activity, { lastToolName: 'Read' })
  expect(activity.items()[0]).toMatchObject({
    name: 'build-ticket',
    progress: {
      description: 'Reviewing the diff',
      summary: 'Checked 3 of 5 files',
      lastToolName: 'Read'
    }
  })
})

it('shows the description reported at spawn until a later beat reports something else', () => {
  const activity = new BackgroundActivity()
  spawn(activity, { name: 'build-ticket', description: 'Build ENG-20' })
  expect(activity.items()[0]).toMatchObject({
    name: 'build-ticket',
    progress: { description: 'Build ENG-20' }
  })
  progress(activity, { summary: 'Wrote the tests' })
  expect(activity.items()[0].progress).toEqual({
    description: 'Build ENG-20',
    summary: 'Wrote the tests'
  })
})

it('does not repeat the task name as progress', () => {
  const activity = new BackgroundActivity()
  spawn(activity, { description: 'npm test' })
  spawn(activity, { name: 'build-ticket', description: 'build-ticket' })
  expect(activity.items()[0].progress).toBeUndefined()
})

it('cuts reported progress text to a bounded length', () => {
  const activity = new BackgroundActivity()
  spawn(activity)
  progress(activity, { summary: 'x'.repeat(5000) })
  expect(activity.items()[0].progress?.summary).toHaveLength(PROGRESS_TEXT_LIMIT)
})
