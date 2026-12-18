import { expect, it } from 'vitest'
import type { AnyMessage } from '@agentclientprotocol/sdk'
import { AIR_NOTIFICATION, airMessages } from '../../src/main/agents/air-stream'
import { parseAirEnvelope } from '../../src/main/agents/air'

async function route(messages: AnyMessage[]): Promise<AnyMessage[]> {
  const input = new ReadableStream<AnyMessage>({
    start(controller) {
      messages.forEach((message) => controller.enqueue(message))
      controller.close()
    }
  })
  const reader = input.pipeThrough(airMessages()).getReader()
  const output: AnyMessage[] = []
  for (;;) {
    const { done, value } = await reader.read()
    if (done) return output
    output.push(value)
  }
}

function message(sessionId: string, update: object): AnyMessage {
  return { jsonrpc: '2.0', method: 'session/update', params: { sessionId, update } }
}

it('preserves standard, AIR and child envelope order', async () => {
  const first = message('root', {
    sessionUpdate: 'agent_message_chunk',
    content: { type: 'text', text: 'привет' }
  })
  const spawned = message('root', {
    sessionUpdate: 'subagent_spawned',
    subagentSessionId: 'child'
  })
  const child = message('child', {
    sessionUpdate: 'agent_message_chunk',
    content: { type: 'text', text: 'child text' }
  })
  expect(await route([first, spawned, child])).toEqual([
    first,
    { ...spawned, method: AIR_NOTIFICATION },
    child
  ])
})

it('drops an unknown kind and passes the following RPC response', async () => {
  const response: AnyMessage = { jsonrpc: '2.0', id: 1, result: {} }
  expect(await route([message('root', { sessionUpdate: 'future_kind' }), response])).toEqual([
    response
  ])
})

it('accepts shell tasks and new states but rejects missing task identities', () => {
  const shell = {
    sessionId: 'root',
    update: {
      sessionUpdate: 'async_task_spawned',
      asyncTaskId: 't',
      name: 'npm test',
      taskType: 'shell',
      showInTranscript: false,
      canStop: true,
      toolCallId: 'c'
    }
  }
  const future = {
    sessionId: 'root',
    update: {
      sessionUpdate: 'async_task_state_update',
      asyncTaskId: 't',
      state: 'future_state'
    }
  }
  expect(parseAirEnvelope(shell)).toEqual(shell)
  expect(parseAirEnvelope(future)).toEqual(future)
  expect(() =>
    parseAirEnvelope({
      sessionId: 'root',
      update: {
        sessionUpdate: 'async_task_spawned'
      }
    })
  ).toThrow('Malformed AIR update: async_task_spawned')
})
