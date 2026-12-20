import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { expect, it, onTestFinished } from 'vitest'
import { FAKE_AGENT } from '../fixtures/fake-agent-command'

interface Message {
  id?: string | number
  method?: string
  result?: { sessionId?: string; outcome?: string }
}

interface Agent {
  cwd: string
  write: (...messages: object[]) => void
  next: (match: (message: Message) => boolean) => Promise<Message>
}

function startAgent(): Agent {
  const cwd = mkdtempSync(join(tmpdir(), 'moly-fake-steer-'))
  const child = spawn(process.execPath, [FAKE_AGENT], { cwd })
  onTestFinished(async () => {
    if (child.exitCode === null && child.signalCode === null) {
      const exited = once(child, 'exit')
      child.kill()
      await exited
    }
    rmSync(cwd, { recursive: true, force: true })
  })
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]()
  const next: Agent['next'] = async (match) => {
    for (;;) {
      const { value, done } = await lines.next()
      if (done) throw new Error('The fake agent exited before the expected message')
      const message = JSON.parse(value) as Message
      if (match(message)) return message
    }
  }
  const write = (...messages: object[]): void => {
    child.stdin.write(
      messages.map((message) => `${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`).join('')
    )
  }
  return { cwd, write, next }
}

async function openSession(agent: Agent): Promise<string> {
  agent.write({
    id: 1,
    method: 'initialize',
    params: { protocolVersion: 1, clientCapabilities: {} }
  })
  await agent.next((message) => message.id === 1)
  agent.write({ id: 2, method: 'session/new', params: { cwd: agent.cwd, mcpServers: [] } })
  const created = await agent.next((message) => message.id === 2)
  const sessionId = created.result?.sessionId
  if (typeof sessionId !== 'string') throw new Error('The fake agent did not open a session')
  return sessionId
}

const prompt = (sessionId: string, id: number, text: string): object => ({
  id,
  method: 'session/prompt',
  params: { sessionId, prompt: [{ type: 'text', text }] }
})

const steer = (sessionId: string, id: number): object => ({
  id,
  method: '_session/steering',
  params: { sessionId, prompt: [{ type: 'text', text: 'reason' }] }
})

it('answers promptRequired to a steer that arrives with the answer that ends the turn', async () => {
  const agent = startAgent()
  const sessionId = await openSession(agent)
  agent.write(prompt(sessionId, 3, 'PERMISSION git push'))
  const asked = await agent.next((message) => message.method === 'session/request_permission')

  agent.write(
    { id: asked.id, result: { outcome: { outcome: 'selected', optionId: 'reject' } } },
    steer(sessionId, 4)
  )

  const answer = await agent.next((message) => message.id === 4)
  expect(answer.result?.outcome).toBe('promptRequired')
})

it('answers injected to a steer during a turn that is still running', async () => {
  const agent = startAgent()
  const sessionId = await openSession(agent)
  agent.write(prompt(sessionId, 3, 'HOLD'))
  await agent.next((message) => message.method === 'session/update')

  agent.write(steer(sessionId, 4))

  const answer = await agent.next((message) => message.id === 4)
  expect(answer.result?.outcome).toBe('injected')
  writeFileSync(join(agent.cwd, 'fake-release'), '')
  await agent.next((message) => message.id === 3)
})
