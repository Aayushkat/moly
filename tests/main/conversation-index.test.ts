import { DatabaseSync } from 'node:sqlite'
import { mkdtemp, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import {
  ConversationIndex,
  type ConversationPage,
  type ConversationSearch,
  type SavedTranscripts
} from '../../src/main/conversations/conversation-index'
import {
  indexedEntries,
  matchExpression,
  decodeCursor,
  encodeCursor
} from '../../src/main/conversations/indexed-text'
import type { AppState, ChatItem } from '../../src/shared/types'

let directory: string
let file: string
const opened: ConversationIndex[] = []
beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'moly-index-'))
  file = join(directory, 'conversations.sqlite')
})
afterEach(async () => {
  for (const index of opened.splice(0)) index.close()
  await rm(directory, { recursive: true, force: true })
})

const open = (): ConversationIndex => {
  const index = ConversationIndex.open(file)
  opened.push(index)
  return index
}

const state = {
  spaces: [{ id: 'home' }, { id: 'work' }],
  projects: [
    { id: 'p1', spaceId: 'home' },
    { id: 'p2', spaceId: 'work' }
  ],
  tasks: [
    { id: 't1', projectId: 'p1' },
    { id: 't2', projectId: 'p2' }
  ],
  sessions: [
    { id: 'a', taskId: 't1' },
    { id: 'b', taskId: 't1' },
    { id: 'w', taskId: 't2' }
  ]
} as unknown as AppState

const said = (id: string, text: string, createdAt?: string): ChatItem => ({
  kind: 'agent',
  id,
  turnId: 'turn',
  content: [{ type: 'text', text }],
  createdAt
})

const search = (index: ConversationIndex, query: Partial<ConversationSearch>): ConversationPage =>
  index.search(state, { spaceId: 'home', text: '', order: 'relevant', limit: 10, ...query })

it('keeps person prompts and agent replies, not context, Moly prompts, thoughts, tools or notices', () => {
  const prompt = (id: string, text: string, extra: object = {}): ChatItem => ({
    kind: 'user',
    id,
    turnId: 'turn',
    content: [{ type: 'text', text }],
    ...extra
  })
  const items: ChatItem[] = [
    prompt('u', '<moly-task-rules>\nsecret rules\n</moly-task-rules>\n\nBuild the parser', {
      createdAt: '2026-12-01T10:00:00.000Z'
    }),
    prompt('spawned', 'Start the parser task', { origin: 'spawn' }),
    prompt('m', 'From another session', { origin: 'message' }),
    prompt('tr', 'Moved to another login', { origin: 'transfer' }),
    prompt('ctx', 'context', { context: true }),
    ...(['continue', 'compact', 'handoff', 'handover'] as const).map((origin) =>
      prompt(origin, 'Moly prompt', { origin })
    ),
    said('r', 'Parser built'),
    said('blank', '   '),
    { kind: 'thought', id: 'th', turnId: 'turn', content: [{ type: 'text', text: 'hmm' }] },
    {
      kind: 'tool',
      id: 'tool',
      turnId: 'turn',
      title: 'Read',
      toolName: null,
      status: 'completed',
      startedAt: '2026-12-01T10:00:00.000Z',
      content: [],
      output: 'file text'
    },
    { kind: 'notice', id: 'n', turnId: null, text: 'Limit reached' }
  ]
  expect(indexedEntries(items)).toEqual([
    {
      itemId: 'u',
      speaker: 'user',
      text: 'Build the parser',
      at: Date.parse('2026-12-01T10:00:00.000Z')
    },
    { itemId: 'r', speaker: 'agent', text: 'Parser built', at: null }
  ])
})

it('quotes every typed token and matches the last as a prefix', () => {
  expect(matchExpression('  ')).toBeNull()
  expect(matchExpression('foo AND "bar" NEAR(')).toBe('"foo" "AND" """bar""" "NEAR("*')
  expect(decodeCursor(encodeCursor(20, ['a']), ['a'])).toBe(20)
  expect(decodeCursor(encodeCursor(20, ['a']), ['b'])).toBeNull()
  expect(decodeCursor('garbage', ['a'])).toBeNull()
})

it('finds words in any case and without diacritics, in Cyrillic too, and never across spaces', () => {
  const index = open()
  index.replace('a', [said('1', 'Ещё раз проверим кэш café')])
  index.replace('w', [said('2', 'проверим в другом пространстве')])
  expect(search(index, { text: 'ЕЩЕ' }).matches).toMatchObject([{ sessionId: 'a', itemId: '1' }])
  expect(search(index, { text: 'cafe' }).matches).toHaveLength(1)
  expect(search(index, { text: 'провер' }).matches.map((m) => m.sessionId)).toEqual(['a'])
  expect(search(index, { text: 'провер', sessionId: 'w' }).matches).toEqual([])
  expect(search(index, { text: 'NEAR( "unbalanced' }).matches).toEqual([])
})

it('orders newest first, pages with a cursor and refuses it on another search', () => {
  const index = open()
  index.replace('a', [
    said('old', 'deploy notes', '2026-01-01T00:00:00.000Z'),
    said('new', 'deploy notes again', '2026-06-01T00:00:00.000Z')
  ])
  index.replace('b', [said('undated', 'deploy')])
  const first = search(index, { text: 'deploy', order: 'newest', limit: 2 })
  expect(first.matches.map((m) => m.itemId)).toEqual(['new', 'old'])
  expect(first.matches[0]?.speaker).toBe('agent')
  expect(first.matches[0]?.segments.map((segment) => segment.text).join('')).toBe(
    'deploy notes again'
  )
  const second = search(index, {
    text: 'deploy',
    order: 'newest',
    limit: 2,
    cursor: first.cursor ?? ''
  })
  expect(second).toEqual({
    matches: [expect.objectContaining({ itemId: 'undated' })],
    cursor: null
  })
  expect(() =>
    search(index, { text: 'deploy', order: 'relevant', cursor: first.cursor ?? '' })
  ).toThrow('belongs to another search')
  expect(() => search(index, { text: 'deploy', limit: 0 })).toThrow('at least 1')
})

it('orders by relevance and pages through it', () => {
  const index = open()
  index.replace('a', [
    said('once', 'a long reply that mentions the parser once among many other words here'),
    said('twice', 'parser parser')
  ])
  const first = search(index, { text: 'parser', limit: 1 })
  expect(first.matches.map((m) => m.itemId)).toEqual(['twice'])
  const second = search(index, { text: 'parser', limit: 1, cursor: first.cursor ?? '' })
  expect(second.matches.map((m) => m.itemId)).toEqual(['once'])
  expect(second.cursor).toBeNull()
})

it('replaces a session on save and forgets it on removal', () => {
  const index = open()
  index.replace('a', [said('1', 'first draft')])
  index.replace('a', [said('2', 'second draft')])
  expect(search(index, { text: 'draft' }).matches.map((m) => m.itemId)).toEqual(['2'])
  index.remove('a')
  expect(search(index, { text: 'draft' }).matches).toEqual([])
})

it('keeps the file private and rebuilds it after a format change or corruption', async () => {
  const index = open()
  index.replace('a', [said('1', 'kept text')])
  index.close()
  expect((await stat(file)).mode & 0o777).toBe(0o600)
  expect(search(open(), { text: 'kept' }).matches).toHaveLength(1)
  opened.splice(0).forEach((each) => each.close())

  const raw = new DatabaseSync(file)
  raw.exec('PRAGMA user_version = 999')
  raw.close()
  expect(search(open(), { text: 'kept' }).matches).toEqual([])
  opened.splice(0).forEach((each) => each.close())

  await writeFile(file, 'not a database')
  const rebuilt = open()
  rebuilt.replace('a', [said('1', 'fresh text')])
  expect(search(rebuilt, { text: 'fresh' }).matches).toHaveLength(1)
})

it('catches up on transcripts newer than their rows and drops sessions gone from state', async () => {
  const index = open()
  index.replace('a', [said('1', 'stale words')], 100)
  index.replace('b', [said('2', 'current words')], 500)
  index.replace('gone', [said('3', 'removed words')], 100)
  const loads: string[] = []
  const transcripts: SavedTranscripts = {
    savedAt: async (id) => ({ a: 200, b: 400, w: 300 })[id] ?? null,
    read: async (id) => {
      loads.push(id)
      return [said(`${id}-new`, 'fresh words')]
    }
  }
  index.replace('lost', [said('4', 'lost words')], 100)
  await index.catchUp(() => new Set(['a', 'b', 'w', 'lost']), transcripts)
  expect(loads).toEqual(['a', 'w'])
  expect(
    search(index, { text: 'words' })
      .matches.map((m) => m.itemId)
      .sort()
  ).toEqual(['2', 'a-new'])
  expect(
    index.search(state, { spaceId: 'work', text: 'fresh', order: 'relevant', limit: 5 }).matches
  ).toHaveLength(1)
})

it('lets a save that lands during catch-up win over the older transcript', async () => {
  const index = open()
  const transcripts: SavedTranscripts = {
    savedAt: async () => 200,
    read: async (id) => {
      index.replace(id, [said('live', 'newest reply')], 300)
      return [said('old', 'older reply')]
    }
  }
  await index.catchUp(() => new Set(['a']), transcripts)
  expect(search(index, { text: 'reply' }).matches.map((m) => m.itemId)).toEqual(['live'])
})

it('keeps indexing past a transcript it cannot read and skips one it cannot parse', async () => {
  const index = open()
  const log = vi.spyOn(console, 'error').mockImplementation(() => {})
  const transcripts: SavedTranscripts = {
    savedAt: async () => 200,
    read: async (id) => {
      if (id === 'a') throw new Error('Could not read the saved chat.')
      return id === 'b' ? null : [said(`${id}-1`, 'readable words')]
    }
  }
  await index.catchUp(() => new Set(['a', 'b', 'w']), transcripts)
  expect(log).toHaveBeenCalledWith(
    'Indexing a conversation failed',
    'Could not read the saved chat.'
  )
  expect(
    index.search(state, { spaceId: 'work', text: 'readable', order: 'relevant', limit: 5 }).matches
  ).toHaveLength(1)
  log.mockRestore()
})

it('stops following saves and catch-up once closed on quit', async () => {
  const index = ConversationIndex.open(file)
  index.close()
  index.replace('a', [said('1', 'after quit')])
  index.remove('a')
  const read = vi.fn<SavedTranscripts['read']>()
  await index.catchUp(() => new Set(['a']), { savedAt: async () => 1, read })
  expect(read).not.toHaveBeenCalled()
  expect(search(open(), { text: 'quit' }).matches).toEqual([])
})

it('returns FTS highlights as text segments, including accent and prefix matches', () => {
  const index = open()
  index.replace('a', [said('1', '<b>Ещё</b> café deployment')])
  const match = search(index, { text: 'cafe deploy' }).matches[0]
  expect(match?.segments.filter((segment) => segment.match)).toEqual([
    { text: 'café', match: true },
    { text: 'deployment', match: true }
  ])
  expect(match?.segments.map((segment) => segment.text).join('')).toContain('<b>Ещё</b>')
})
