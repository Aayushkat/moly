import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { DispatchOutcome } from '../../src/main/comms/command-registry'
import { MolylabMcp, type MolylabContext } from '../../src/main/comms/molylab-mcp'
import { registerConversationCommands } from '../../src/main/conversations/commands'
import { ConversationIndex } from '../../src/main/conversations/conversation-index'
import { defaultState } from '../../src/main/store'
import { en } from '../../src/renderer/src/strings/en'
import { sessionOf, taskOf } from '../fixtures/session'

let directory: string
let index: ConversationIndex
let mcp: MolylabMcp
const state = defaultState()
const ctx: MolylabContext = { callerSessionId: 'a', spaceId: 'home', linear: false, jira: false }
const store = { get: () => state }
const dispatch = (input: unknown, caller = ctx): Promise<DispatchOutcome> =>
  mcp.commands.dispatch(caller, 'search_conversations', input, { readOnly: true })

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'moly-search-command-'))
  index = ConversationIndex.open(join(directory, 'search.sqlite'))
  state.spaces = ['home', 'other'].map((id) => ({ ...defaultState().spaces[0], id }))
  state.projects = ['home', 'other'].map((spaceId) => ({
    id: spaceId,
    spaceId,
    name: spaceId,
    slug: spaceId,
    repoPath: directory,
    secrets: [],
    overrides: {}
  }))
  state.tasks = ['home', 'other'].map((projectId) => taskOf(projectId, { projectId }))
  state.sessions = [
    sessionOf('a', { taskId: 'home' }),
    sessionOf('b', { taskId: 'home' }),
    sessionOf('foreign', { taskId: 'other' })
  ]
  for (const sessionId of ['a', 'b', 'foreign']) {
    index.replace(
      sessionId,
      Array.from({ length: 25 }, (_, i) => ({
        kind: i % 2 ? ('user' as const) : ('agent' as const),
        id: `${sessionId}-${i}`,
        turnId: 'turn',
        createdAt: new Date(1000 * i).toISOString(),
        content: [{ type: 'text' as const, text: `parser ${'x'.repeat(1000)} ${i}` }]
      }))
    )
  }
  mcp = new MolylabMcp({
    server: { port: 0, route: () => {} },
    store,
    sessions: { transcriptSnapshot: () => [] }
  })
  registerConversationCommands(mcp, store, index)
})

afterEach(async () => {
  vi.restoreAllMocks()
  index.close()
  await rm(directory, { recursive: true, force: true })
})

it('returns bounded pages from only the caller space, with message identity and time', async () => {
  const first = await dispatch({ query: 'parser', order: 'newest' })
  expect(first.kind).toBe('done')
  if (first.kind !== 'done') throw new Error('Expected a page')
  expect(first.value).toMatchObject({
    matches: expect.arrayContaining([
      expect.objectContaining({
        sessionId: 'b',
        itemId: 'b-24',
        speaker: 'agent',
        at: 24000
      })
    ]),
    cursor: expect.any(String)
  })
  const page = first.value as {
    matches: { sessionId: string; itemId: string; snippet: string; at: number }[]
    cursor: string
  }
  expect(page.matches).toHaveLength(20)
  expect(page.matches[0]).not.toHaveProperty('segments')
  expect(page.matches[0]?.snippet.startsWith('parser ')).toBe(true)
  expect(page.matches.every((m) => m.sessionId !== 'foreign' && m.snippet.length <= 400)).toBe(true)
  expect(page.matches.map((m) => m.at)).toEqual(page.matches.map((m) => m.at).sort((a, b) => b - a))
  const second = await dispatch({
    query: 'parser',
    order: 'newest',
    cursor: page.cursor,
    limit: 50
  })
  expect(second.kind).toBe('done')
  if (second.kind !== 'done') throw new Error('Expected a page')
  const next = second.value as typeof page
  expect(next.matches).toHaveLength(30)
  expect(next.cursor).toBeNull()
  expect(
    next.matches.every(
      (m) => m.sessionId !== 'foreign' && !page.matches.some((p) => p.itemId === m.itemId)
    )
  ).toBe(true)
})

it('scopes an optional session and refuses foreign, missing and removing sessions', async () => {
  expect(await dispatch({ query: 'parser', sessionId: 'b', limit: 1 })).toMatchObject({
    kind: 'done',
    value: { matches: [{ sessionId: 'b' }], cursor: expect.any(String) }
  })
  state.sessions.push(sessionOf('removing', { taskId: 'home', removing: true }))
  for (const sessionId of ['foreign', 'missing', 'removing']) {
    expect(await dispatch({ query: 'parser', sessionId })).toEqual({
      kind: 'failed',
      text: en.comms.sessionNotFound
    })
  }
})

it('does not expose or execute search for checker sessions', async () => {
  state.sessions[0].checker = { chain: 'chain', item: 'W1', step: 'lean-audit', reminders: 0 }
  const search = vi.spyOn(index, 'search')
  expect(mcp.commands.visible(ctx).some(({ name }) => name === 'search_conversations')).toBe(false)
  expect(await dispatch({ query: 'parser' })).toEqual({ kind: 'unavailable' })
  expect(search).not.toHaveBeenCalled()
})

it('defaults to relevance and validates page size and order before searching', async () => {
  const search = vi.spyOn(index, 'search')
  await dispatch({ query: 'parser' })
  expect(search).toHaveBeenCalledWith(
    state,
    expect.objectContaining({ spaceId: 'home', order: 'relevant', limit: 20 })
  )
  search.mockClear()
  for (const input of [
    { limit: 0 },
    { limit: 51 },
    { limit: 1.5 },
    { order: 'oldest' },
    { query: '' }
  ]) {
    expect(await dispatch({ query: 'parser', ...input })).toMatchObject({ kind: 'failed' })
  }
  expect(search).not.toHaveBeenCalled()
})

it('distinguishes a bad cursor from a search failure and hides unavailable search', async () => {
  const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
  expect(await dispatch({ query: 'parser', cursor: 'bad' })).toEqual({
    kind: 'failed',
    text: en.comms.searchConversations.badCursor
  })
  vi.spyOn(index, 'search').mockImplementation(() => {
    throw new Error('private database detail')
  })
  expect(await dispatch({ query: 'parser' })).toEqual({
    kind: 'failed',
    text: en.comms.searchConversations.failed
  })
  expect(logged).toHaveBeenCalledWith('Searching conversations failed', 'private database detail')
  registerConversationCommands(mcp, store, undefined)
  expect(await dispatch({ query: 'parser' })).toEqual({ kind: 'unavailable' })
  expect(mcp.commands.visible(ctx).some(({ name }) => name === 'search_conversations')).toBe(false)
})

it('does not split a surrogate pair when shortening a snippet', async () => {
  vi.spyOn(index, 'search').mockReturnValue({
    matches: [
      {
        sessionId: 'a',
        itemId: 'a-0',
        speaker: 'agent',
        at: null,
        segments: [
          { text: 'x'.repeat(100), match: false },
          { text: `${'x'.repeat(298)}😀tail`, match: true }
        ]
      }
    ],
    cursor: null
  })
  expect(await dispatch({ query: 'parser' })).toMatchObject({
    kind: 'done',
    value: { matches: [{ snippet: `${'x'.repeat(398)}…` }] }
  })
})
