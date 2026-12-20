import { terminateProcessGroup } from '../../src/main/agents/process-group'
import type { SessionUpdate } from '@agentclientprotocol/sdk'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { isAirUpdate } from '../../src/main/agents/air'
import type { UpdateEnvelope } from '../../src/main/agents/air'
import { AcpSession, type StartOptions } from '../../src/main/agents/acp-session'
import { claudeSessionMeta } from '../../src/main/agents/claude-session-meta'
import { writeSandboxProfile } from '../../src/main/grok/sandbox-file'
import { t } from '../../src/renderer/src/strings/t'
import { solidPng } from '../fixtures/png'
import { fakeAgentCommand } from '../fixtures/fake-agent-command'

vi.mock('../../src/main/agents/process-group', async (original) => ({
  ...(await original<typeof import('../../src/main/agents/process-group')>()),
  terminateProcessGroup: vi.fn(
    (await original<typeof import('../../src/main/agents/process-group')>()).terminateProcessGroup
  )
}))

describe('AcpSession', () => {
  let cwd: string
  const sessions: AcpSession[] = []

  beforeEach(() => {
    cwd = mkdtempSync(join(tmpdir(), 'moly-acp-'))
    vi.stubEnv('CLAUDE_CONFIG_DIR', undefined)
    vi.stubEnv('CODEX_HOME', undefined)
    vi.stubEnv('MOLY_AGENT_COMMAND', fakeAgentCommand())
  })

  afterEach(async () => {
    vi.useRealTimers()
    await Promise.all(sessions.splice(0).map((session) => session.dispose()))
    vi.unstubAllEnvs()
    rmSync(cwd, { recursive: true, force: true })
  })

  async function start(
    onPermission?: StartOptions['onPermission'],
    kind: StartOptions['kind'] = 'claude',
    onQuestion?: StartOptions['onQuestion']
  ): Promise<AcpSession> {
    const session = await AcpSession.spawn({
      kind,
      onQuestion,
      cwd,
      pathValue: process.env['PATH'] ?? '',
      nodeRunner: process.execPath,
      baseEnv: process.env,
      onPermission:
        onPermission ?? (() => Promise.reject(new Error('Unexpected permission request')))
    })
    sessions.push(session)
    await session.initialize()
    return session
  }

  function collectUpdates(session: AcpSession): SessionUpdate[] {
    const updates: SessionUpdate[] = []
    session.on('update', ({ update }) => {
      if (!isAirUpdate(update)) updates.push(update)
    })
    return updates
  }

  function agentText(updates: SessionUpdate[]): string[] {
    return updates.flatMap((update) =>
      update.sessionUpdate === 'agent_message_chunk' && update.content.type === 'text'
        ? [update.content.text]
        : []
    )
  }

  it('plays Grok: no mode option, edit requests with their path, an _x.ai notification ignored, session/load replaying the turns', async () => {
    vi.stubEnv('GROK_HOME', cwd)
    const requests: string[] = []
    const grok = await start(async (request) => {
      requests.push(`${request.toolCall.kind}:${request.toolCall.locations?.[0]?.path}`)
      return { outcome: { outcome: 'selected', optionId: 'allow-once' } }
    }, 'grok')
    const created = await grok.newSession()
    expect(created.configOptions.map(({ id }) => id)).toEqual(['model', 'reasoning_effort'])
    const updates = collectUpdates(grok)
    await expect(grok.prompt(`WRITE ${join(cwd, 'a.txt')}`)).resolves.toMatchObject({
      stopReason: 'end_turn'
    })
    expect(requests).toEqual([`edit:${join(cwd, 'a.txt')}`])
    expect(agentText(updates)).toContain('allow-once')

    const loaded = await start(undefined, 'grok')
    const replayed = collectUpdates(loaded)
    await loaded.loadSession(created.sessionId)
    expect(agentText(replayed)).toContain('allow-once')
  })

  it('Grok refusing to start under a sandbox profile it cannot apply fails the start with what it said, not a bare exit code', async () => {
    vi.stubEnv('GROK_HOME', cwd)
    vi.stubEnv('GROK_SANDBOX', 'moly-missing')

    const refused = start(undefined, 'grok')

    await expect(refused).rejects.toThrow(
      t('errors.grok.refusedToStart', {
        code: 1,
        output:
          "warning: sandbox could not be applied: Custom sandbox profile 'moly-missing' not found.\n" +
          "error: could not apply the 'moly-missing' sandbox profile. Refusing to start."
      })
    )
  })

  it('a Grok crash after it started reports only the exit code, never what it wrote to stderr', async () => {
    vi.stubEnv('GROK_HOME', cwd)
    const grok = await start(undefined, 'grok')
    await grok.newSession()

    await expect(grok.prompt('CRASH')).rejects.toThrow(t('errors.agentExited', { code: '3' }))
  })

  it('Grok starts under the sandbox profile Moly Lab wrote into its GROK_HOME', async () => {
    vi.stubEnv('GROK_HOME', cwd)
    vi.stubEnv('GROK_SANDBOX', 'moly-p1')
    await writeSandboxProfile(cwd, 'moly-p1', ['/other'])

    const grok = await start(undefined, 'grok')

    await expect(grok.newSession()).resolves.toMatchObject({ sessionId: expect.any(String) })
  })

  it('prompt returns the token usage the agent reports at the top of its response', async () => {
    const session = await start()
    await session.newSession()
    await expect(session.prompt('TOKENS')).resolves.toMatchObject({
      tokenUsage: { inputTokens: 11, outputTokens: 5 }
    })
    await expect(session.prompt('hello')).resolves.toMatchObject({ tokenUsage: undefined })
  })

  it('receives SDK limit notifications only in a session that asks for them', async () => {
    const plain = await start()
    await plain.newSession({ claudeCode: { options: {} } })
    const plainUpdates: UpdateEnvelope[] = []
    plain.on('update', (update) => plainUpdates.push(update))
    await plain.prompt('SDK_LIMIT_EVENT')
    expect(JSON.stringify(plainUpdates)).not.toContain('_claude/rateLimit')

    const session = await start()
    const { sessionId } = await session.newSession(claudeSessionMeta({}))
    const updates: UpdateEnvelope[] = []
    session.on('update', (update) => updates.push(update))
    await session.prompt('SDK_LIMIT_EVENT')
    expect(updates).toContainEqual({
      sessionId,
      update: {
        sessionUpdate: 'session_info_update',
        _meta: {
          '_claude/rateLimit': {
            status: 'allowed',
            rateLimitType: 'five_hour',
            resetsAt: 1800000000
          }
        }
      }
    })
  })

  it('dispose retries a process-group termination that previously failed', async () => {
    const session = await start()
    vi.mocked(terminateProcessGroup).mockRejectedValueOnce(new Error('termination failed'))
    await expect(session.dispose()).rejects.toThrow('termination failed')
    const retry = session.dispose()
    expect(session.dispose()).toBe(retry)
    await expect(retry).resolves.toBeUndefined()
    expect(session.dispose()).toBe(retry)
    expect(terminateProcessGroup).toHaveBeenCalledTimes(2)
    vi.mocked(terminateProcessGroup).mockClear()
  })

  it('initialize advertises images and a prompt carries them', async () => {
    const session = await start()
    expect(session.initializeResponse?.agentCapabilities?.promptCapabilities?.image).toBe(true)
    await session.newSession()
    const updates = collectUpdates(session)
    await session.prompt('IMAGES', [
      { mimeType: 'image/png', data: solidPng(10, 10).toString('base64') }
    ])
    expect(agentText(updates)).toEqual(['images:image/png 10x10'])
  })

  it('keeps quoted chips in non-owning parts as text', async () => {
    const session = await start()
    await session.newSession()
    const updates = collectUpdates(session)
    await session.prompt(
      [
        { text: 'ORDER quoted [Image #1]', images: false },
        { text: 'see [Image #1]', images: true }
      ],
      [{ mimeType: 'image/png', data: solidPng(10, 10).toString('base64') }]
    )
    expect(agentText(updates)).toEqual([
      'order:"ORDER quoted [Image #1]\n\n"|"see "|"[Image #1]"|<image>'
    ])
  })

  it('initialize can refuse image support', async () => {
    vi.stubEnv('FAKE_AGENT_NO_IMAGE', '1')
    const session = await start()
    expect(session.initializeResponse?.agentCapabilities?.promptCapabilities?.image).toBe(false)
  })

  it('the short-reply marker makes the fake agent return only ok', async () => {
    writeFileSync(join(cwd, 'fake-short-reply'), '')
    const session = await start()
    await session.newSession()
    const updates = collectUpdates(session)
    await session.prompt('Write a handover')
    expect(agentText(updates)).toEqual(['ok'])
  })

  it('newSession returns the session id and its config options', async () => {
    const session = await start()
    expect(await session.newSession()).toEqual({
      sessionId: expect.any(String),
      configOptions: expect.arrayContaining([expect.objectContaining({ id: 'model' })])
    })
  })

  it('prompt streams two chunks then resolves end_turn', async () => {
    const session = await start()
    await session.newSession()
    const updates = collectUpdates(session)
    await expect(session.prompt('hi')).resolves.toEqual({ stopReason: 'end_turn' })
    expect(agentText(updates)).toEqual(['echo: ', 'hi'])
  })

  it('permission request is answered through onPermission', async () => {
    const onPermission = vi.fn<StartOptions['onPermission']>(async () => ({
      outcome: { outcome: 'selected', optionId: 'allow' }
    }))
    const session = await start(onPermission)
    await session.newSession()
    const updates = collectUpdates(session)
    await session.prompt('PERMISSION')
    expect(onPermission).toHaveBeenCalledWith(
      expect.objectContaining({
        options: [
          { optionId: 'allow', name: 'Allow', kind: 'allow_once' },
          { optionId: 'reject', name: 'Reject', kind: 'reject_once' }
        ]
      })
    )
    expect(agentText(updates).join('')).toContain('allow')
  })

  it('loadSession replays previous turns, including the image block and both tool updates', async () => {
    const first = await start()
    const { sessionId } = await first.newSession()
    await first.prompt('hi')
    await first.prompt('IMAGE')
    first.dispose()

    const second = await start()
    const updates = collectUpdates(second)
    await second.loadSession(sessionId)
    expect(
      updates.filter(
        (update) =>
          update.sessionUpdate !== 'usage_update' && update.sessionUpdate !== 'session_info_update'
      )
    ).toMatchObject([
      { sessionUpdate: 'user_message_chunk', content: { type: 'text', text: 'hi' } },
      { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'echo: ' } },
      { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'hi' } },
      { sessionUpdate: 'user_message_chunk', content: { type: 'text', text: 'IMAGE' } },
      { sessionUpdate: 'agent_message_chunk', content: { type: 'image', mimeType: 'image/png' } },
      { sessionUpdate: 'tool_call', toolCallId: expect.any(String), status: 'pending' },
      {
        sessionUpdate: 'tool_call_update',
        toolCallId: expect.any(String),
        status: 'completed',
        content: [{ type: 'content', content: { type: 'text', text: 'tool output' } }]
      }
    ])
  })

  it('forkSession opens a session holding the history up to the named message, with its _meta', async () => {
    const first = await start()
    const { sessionId } = await first.newSession()
    const updates = collectUpdates(first)
    await first.prompt('MESSAGE one')
    await first.prompt('MESSAGE two')
    const reply = updates.find((update) => update.sessionUpdate === 'agent_message_chunk')
    const messageId = reply && 'messageId' in reply ? reply.messageId : undefined
    const meta = {
      jetbrains: {
        air: {
          fork: {
            version: 1,
            messageId: messageId ?? '',
            messageFingerprint: '',
            messageOccurrence: 1
          }
        }
      }
    } as const

    const second = await start()
    expect(second.canFork).toBe(true)
    const forked = await second.forkSession(sessionId, meta, [], 'rules')

    const third = await start()
    const replayed = collectUpdates(third)
    await third.loadSession(forked.sessionId)
    expect(agentText(replayed)).toEqual(['one'])
    const sent = collectUpdates(second)
    await second.prompt('META')
    expect(JSON.parse(agentText(sent).join(''))).toEqual(meta)
  })

  it('reports no fork capability for an agent that cannot fork', async () => {
    vi.stubEnv('FAKE_AGENT_NO_FORK', '1')
    expect((await start()).canFork).toBe(false)
  })

  it('gives IMAGE tool calls unique ids across turns', async () => {
    const session = await start()
    await session.newSession()
    const updates = collectUpdates(session)
    await session.prompt('IMAGE')
    await session.prompt('IMAGE')
    const ids = updates.flatMap((update) =>
      update.sessionUpdate === 'tool_call' ? [update.toolCallId] : []
    )
    expect(new Set(ids).size).toBe(2)
  })

  it('RETRY sends the Codex retry error, holds on the release file, then writes a chunk', async () => {
    const session = await start()
    await session.newSession()
    const updates = collectUpdates(session)
    const retry = new Promise<SessionUpdate>((resolve) =>
      session.on('update', ({ update }) => {
        if (update.sessionUpdate === 'session_info_update') resolve(update)
      })
    )
    const pending = session.prompt('RETRY 3/5')
    expect(await retry).toMatchObject({
      _meta: { codex: { error: { willRetry: true, message: 'Reconnecting... 3/5' } } }
    })
    expect(agentText(updates)).toEqual([])
    writeFileSync(join(cwd, 'fake-release'), '')
    await expect(pending).resolves.toEqual({ stopReason: 'end_turn' })
    expect(agentText(updates)).toEqual(['retried'])
  })

  it('cancels a held turn without sending its remaining text', async () => {
    const session = await start()
    await session.newSession()
    const updates = collectUpdates(session)
    const chunk = new Promise<void>((resolve) => session.once('update', () => resolve()))
    const pending = session.prompt('HOLD')
    await chunk
    await session.cancel()
    await expect(pending).resolves.toEqual({ stopReason: 'cancelled' })
    expect(agentText(updates)).toEqual(['echo: '])
    await expect(session.prompt('hi')).resolves.toEqual({ stopReason: 'end_turn' })
  })

  it('cancels while a permission reply is pending', async () => {
    const asked = Promise.withResolvers<void>()
    const reply = Promise.withResolvers<Awaited<ReturnType<StartOptions['onPermission']>>>()
    const session = await start(() => {
      asked.resolve()
      return reply.promise
    })
    await session.newSession()
    const updates = collectUpdates(session)
    const pending = session.prompt('PERMISSION')
    await asked.promise
    await session.cancel()
    await expect(pending).resolves.toEqual({ stopReason: 'cancelled' })
    reply.resolve({ outcome: { outcome: 'selected', optionId: 'allow' } })
    await session.prompt('hi')
    expect(agentText(updates)).toEqual(['echo: ', 'hi'])
  })

  it('CRASH emits "exit" with code 3 and rejects the pending prompt', async () => {
    const session = await start()
    await session.newSession()
    const exitCode = new Promise((resolve) => session.once('exit', resolve))
    await expect(session.prompt('CRASH')).rejects.toThrow('Agent process exited (code 3)')
    await expect(exitCode).resolves.toBe(3)
  })

  it('newSession forwards _meta to the agent', async () => {
    const meta = { claudeCode: { options: { disallowedTools: ['ListAgents'] } } }
    const session = await start()
    await session.newSession(meta)
    const updates = collectUpdates(session)
    await session.prompt('META')
    expect(JSON.parse(agentText(updates).join(''))).toEqual(meta)
  })

  it('newSession and loadSession append the system prompt as one text block', async () => {
    const session = await start()
    const { sessionId } = await session.newSession(undefined, [], 'Rules.')
    const updates = collectUpdates(session)
    await session.prompt('SYSTEM')
    const expected = { mode: 'append', content: [{ type: 'text', text: 'Rules.' }] }
    expect(JSON.parse(agentText(updates).join(''))).toEqual(expected)
    const other = await start()
    await other.loadSession(sessionId, undefined, [], 'Rules.')
    const replayed = collectUpdates(other)
    await other.prompt('SYSTEM')
    expect(JSON.parse(agentText(replayed).at(-1) ?? '')).toEqual(expected)
  })

  it('puts the rules ahead of each prompt for an agent that cannot take system guidance', async () => {
    vi.stubEnv('FAKE_AGENT_NO_SYSTEM_PROMPT', '1')
    const session = await start()
    await session.newSession(undefined, [], 'Rules.')
    const updates = collectUpdates(session)
    await session.prompt('hello')
    await session.prompt('again')
    expect(agentText(updates).join('')).toContain('echo: Rules.\n\nhello')
    expect(agentText(updates).join('')).toContain('Rules.\n\nagain')
  })

  it('spawns with the launch environment without inheriting the app config directory', async () => {
    vi.stubEnv('CLAUDE_CONFIG_DIR', '/elsewhere/profile')
    const withoutConfig = { ...process.env }
    delete withoutConfig['CLAUDE_CONFIG_DIR']
    for (const [baseEnv, expected] of [
      [{ ...process.env, CLAUDE_CONFIG_DIR: join(cwd, 'account') }, join(cwd, 'account')],
      [withoutConfig, 'unset']
    ] as const) {
      const session = await AcpSession.spawn({
        kind: 'claude',
        cwd,
        pathValue: process.env['PATH'] ?? '',
        nodeRunner: process.execPath,
        baseEnv,
        onPermission: () => Promise.reject(new Error('Unexpected permission request'))
      })
      sessions.push(session)
      await session.initialize()
      await session.newSession()
      const updates = collectUpdates(session)
      await session.prompt('ENV CLAUDE_CONFIG_DIR')
      expect(agentText(updates)).toEqual([`env:CLAUDE_CONFIG_DIR=${expected}`])
    }
  })

  it('newSession and loadSession forward mcpServers', async () => {
    const first = await start()
    const { sessionId } = await first.newSession(undefined, [
      { type: 'http', name: 'linear', url: 'https://mcp.linear.test/mcp', headers: [] }
    ])
    const created = collectUpdates(first)
    await first.prompt('MCP')
    expect(agentText(created)).toEqual(['mcp:linear'])
    first.dispose()

    const second = await start()
    await second.loadSession(sessionId, undefined, [
      { name: 'files', command: 'files-mcp', args: [], env: [] },
      { type: 'http', name: 'sentry', url: 'https://mcp.sentry.test/mcp', headers: [] }
    ])
    const loaded = collectUpdates(second)
    await second.prompt('MCP')
    expect(agentText(loaded)).toEqual(['mcp:files,sentry'])
  })

  it.each(['claude', 'codex'] as const)(
    'bridges native %s questions through ACP form elicitation',
    async (kind) => {
      const onQuestion = vi.fn<NonNullable<StartOptions['onQuestion']>>(async () => ({
        action: 'accept',
        content: { question_0: 'Yes, file it (Recommended)' }
      }))
      const session = await start(undefined, kind, onQuestion)
      await session.newSession()
      const updates = collectUpdates(session)
      await session.prompt('CAPABILITIES')
      expect(JSON.parse(agentText(updates).join('')).elicitation).toEqual({ form: {} })
      updates.length = 0
      await session.prompt('QUESTION')
      expect(onQuestion).toHaveBeenCalledOnce()
      expect(onQuestion.mock.calls[0][0]).toMatchObject({
        mode: 'form',
        message: 'File the issue?'
      })
      expect(JSON.parse(agentText(updates).join(''))).toEqual({
        action: 'accept',
        content: { question_0: 'Yes, file it (Recommended)' }
      })
    }
  )

  it('declares exactly the supported AIR capabilities and keeps initialize metadata', async () => {
    const session = await start()
    await session.newSession()
    const updates = collectUpdates(session)
    await session.prompt('CAPABILITIES')
    expect(JSON.parse(agentText(updates).join(''))._meta).toEqual({
      terminal_output_delta: true,
      jetbrains: {
        air: {
          version: 1,
          capabilities: [
            'asyncTasks',
            'nativeSubagentSessions',
            'loadReplayEnd',
            'recommendedValue',
            'sessionFailure'
          ]
        }
      }
    })
    expect(session.initializeResponse?._meta).toMatchObject({
      steering: { supported: true },
      jetbrains: { air: { goal: { version: 1 } } }
    })
  })

  it('declares typed failures only to Claude, so Codex keeps sending its error text', async () => {
    vi.stubEnv('CODEX_HOME', cwd)
    const codex = await start(undefined, 'codex')
    await codex.newSession()
    const updates = collectUpdates(codex)
    await codex.prompt('CAPABILITIES')
    expect(JSON.parse(agentText(updates).join(''))._meta.jetbrains.air.capabilities).not.toContain(
      'sessionFailure'
    )
  })

  describe('a Claude turn that ends with a typed failure', () => {
    const LIMIT = "You've hit your limit · resets 3pm"
    const command = (failure: Record<string, unknown>): string =>
      `SESSION_FAILURE ${JSON.stringify({ id: 'turn:error', revision: 1, severity: 'error', ...failure })}`

    it('rejects as Claude did before and shows the usage limit text as a reply', async () => {
      const session = await start()
      await session.newSession()
      const updates = collectUpdates(session)
      const failed = session.prompt(command({ category: 'limit', actions: [], title: LIMIT }))
      await expect(failed).rejects.toMatchObject({
        code: -32603,
        message: `Internal error: ${LIMIT}`,
        data: { errorKind: 'rate_limit' }
      })
      expect(agentText(updates)).toEqual([LIMIT])
    })

    it('a lost connection rejects as a connection cut with no reply', async () => {
      const session = await start()
      await session.newSession()
      const updates = collectUpdates(session)
      const title = 'The connection to Claude was lost.'
      await expect(
        session.prompt(command({ category: 'connection', actions: ['new_session'], title }))
      ).rejects.toMatchObject({ data: { errorKind: 'transport_lost' } })
      expect(agentText(updates)).toEqual([])
    })

    it('a session-scoped failure passes through live and replays as the reply it was', async () => {
      const session = await start()
      const { sessionId } = await session.newSession()
      const updates = collectUpdates(session)
      await expect(
        session.prompt(command({ category: 'limit', actions: [], title: LIMIT, scope: 'session' }))
      ).resolves.toMatchObject({ stopReason: 'end_turn' })
      expect(agentText(updates)).toEqual([])
      expect(updates.map(({ sessionUpdate }) => sessionUpdate)).toContain('session_info_update')

      const loaded = await start()
      const replayed = collectUpdates(loaded)
      await loaded.loadSession(sessionId)
      expect(agentText(replayed)).toContain(LIMIT)
      const after = collectUpdates(loaded)
      await loaded.prompt(
        command({ category: 'limit', actions: [], title: LIMIT, scope: 'session' })
      )
      expect(agentText(after)).toEqual([])
    })
  })

  it('advertises session notices so adapters send notices instead of bold agent text', async () => {
    const session = await start()
    await session.newSession()
    const updates = collectUpdates(session)
    await session.prompt('CAPABILITIES')
    expect(JSON.parse(agentText(updates).join('')).session).toEqual({ notices: {} })
  })

  it.each(['response-first', 'marker-first'])(
    'Claude replay waits for both response and marker (%s)',
    async (order) => {
      vi.stubEnv('FAKE_AGENT_REPLAY_ORDER', order)
      const asked = Promise.withResolvers<void>()
      const reply = Promise.withResolvers<Awaited<ReturnType<StartOptions['onPermission']>>>()
      const session = await start(() => {
        asked.resolve()
        return reply.promise
      })
      const { sessionId } = await session.newSession()
      let loaded = false
      const pending = session.loadSession(sessionId).then((result) => {
        loaded = true
        return result
      })
      await asked.promise
      await session.ext('_session/goal', { sessionId, action: 'clear' })
      expect(loaded).toBe(false)
      reply.resolve({ outcome: { outcome: 'cancelled' } })
      await pending
      expect(loaded).toBe(true)
    }
  )

  it('Codex replay completes at the response without a replay-end marker', async () => {
    vi.stubEnv('FAKE_AGENT_REPLAY_ORDER', 'no-marker')
    const session = await start(undefined, 'codex')
    const { sessionId } = await session.newSession()
    await expect(session.loadSession(sessionId)).resolves.toMatchObject({
      configOptions: expect.any(Array)
    })
  })

  it('fails a Claude load whose replay-end marker is still missing 10 s after the response', async () => {
    vi.stubEnv('FAKE_AGENT_REPLAY_ORDER', 'no-marker')
    const session = await start()
    const { sessionId } = await session.newSession()
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    let settled = false
    const load = session.loadSession(sessionId).finally(() => {
      settled = true
    })
    const failed = expect(load).rejects.toThrow(t('errors.replayEndTimeout', { agent: 'claude' }))
    // The deadline starts with the response, which arrives over stdio.
    while (vi.getTimerCount() === 0) await new Promise((resolve) => setImmediate(resolve))
    await vi.advanceTimersByTimeAsync(9_999)
    expect(settled).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    await failed
    expect(session.listenerCount('update')).toBe(0)
  })

  it('disposing after the load response rejects a pending replay-marker wait', async () => {
    vi.stubEnv('FAKE_AGENT_REPLAY_ORDER', 'response-first')
    const asked = Promise.withResolvers<void>()
    const reply = Promise.withResolvers<Awaited<ReturnType<StartOptions['onPermission']>>>()
    const session = await start(() => {
      asked.resolve()
      return reply.promise
    })
    const { sessionId } = await session.newSession()
    const rejected = expect(session.loadSession(sessionId)).rejects.toThrow('Agent process exited')
    await asked.promise
    session.dispose()
    reply.resolve({ outcome: { outcome: 'cancelled' } })
    await rejected
    expect(session.listenerCount('update')).toBe(0)
  })

  it('routes AIR and child envelopes in wire order without an unknown kind breaking RPC', async () => {
    const session = await start()
    const { sessionId } = await session.newSession()
    const updates: UpdateEnvelope[] = []
    session.on('update', (envelope) => updates.push(envelope))
    await session.prompt('AIR')
    expect(updates.map(({ update }) => update.sessionUpdate)).toEqual([
      'subagent_spawned',
      'agent_message_chunk',
      'tool_call',
      'tool_call_update',
      'async_task_spawned',
      'async_task_progress',
      'async_task_state_update',
      'subagent_state_update',
      'agent_message_chunk',
      'usage_update'
    ])
    expect(updates[1].sessionId).not.toBe(sessionId)
    expect(updates[2].sessionId).toBe(sessionId)
    expect(updates[5].update).toMatchObject({
      usage: { totalTokens: 1200, toolUses: 3, durationMs: 4000 }
    })
    await expect(session.ext('_session/goal', { sessionId, action: 'clear' })).resolves.toEqual({})
    await expect(
      session.ext('_session/steering', {
        sessionId,
        prompt: [{ type: 'text', text: 'Adjust' }],
        _meta: { steering: { idleBehavior: 'promptRequired' } }
      })
    ).resolves.toEqual({ outcome: 'promptRequired', reason: 'noRunningTurn' })
    await expect(
      session.ext('_session/async_task/stop', { sessionId, asyncTaskId: 'task' })
    ).resolves.toEqual({ stopped: true })
  })
})
