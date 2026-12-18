import { randomUUID } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { chmodSync, closeSync, openSync, rmSync } from 'node:fs'
import { setImmediate } from 'node:timers/promises'
import type { AppState, ChatItem, ConversationSnippetSegment } from '../../shared/types'
import { t } from '../../renderer/src/strings/t'
import { messageOf } from '../../shared/errors'
import { sessionsInSpace } from '../space-sessions'
import type { SavedChats } from '../agents/saved-chats'
import {
  decodeCursor,
  encodeCursor,
  indexedEntries,
  matchExpression,
  type Speaker
} from './indexed-text'

// Text is stored and matched decomposed (NFD): the tokenizer then drops the marks of letters it
// does not fold itself, so "еще" finds "ещё"; the price is that "й" folds to "и" too. Bump whenever the schema or what indexedEntries keeps changes: a mismatch rebuilds the file.
const FORMAT_VERSION = 1

const SCHEMA = `
  CREATE TABLE sessions (id TEXT PRIMARY KEY, indexed_at INTEGER NOT NULL) STRICT;
  CREATE TABLE entries (
    id INTEGER PRIMARY KEY,
    session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    item_id TEXT NOT NULL,
    speaker TEXT NOT NULL,
    at INTEGER,
    text TEXT NOT NULL
  ) STRICT;
  CREATE INDEX entries_session ON entries(session_id);
  CREATE VIRTUAL TABLE entries_text USING fts5(
    text, content='entries', content_rowid='id', tokenize='unicode61 remove_diacritics 2'
  );
  CREATE TRIGGER entries_added AFTER INSERT ON entries BEGIN
    INSERT INTO entries_text(rowid, text) VALUES (new.id, new.text);
  END;
  CREATE TRIGGER entries_removed AFTER DELETE ON entries BEGIN
    INSERT INTO entries_text(entries_text, rowid, text) VALUES ('delete', old.id, old.text);
  END;
`

export class ConversationCursorError extends Error {
  constructor() {
    super(t('errors.conversationCursorInvalid'))
  }
}

export type SearchOrder = 'relevant' | 'newest'

export interface ConversationSearch {
  spaceId: string
  text: string
  sessionId?: string
  order: SearchOrder
  limit: number
  cursor?: string
}

export interface ConversationMatch {
  sessionId: string
  itemId: string
  speaker: Speaker
  at: number | null
  segments: ConversationSnippetSegment[]
}

export interface ConversationPage {
  matches: ConversationMatch[]
  cursor: string | null
}

export type SavedTranscripts = Pick<SavedChats, 'savedAt' | 'read'>

export class ConversationIndex {
  private closed = false

  private constructor(private readonly db: DatabaseSync) {}

  static open(file: string): ConversationIndex {
    try {
      return new ConversationIndex(openCurrent(file))
    } catch (error) {
      console.error('Rebuilding the conversation index', messageOf(error))
      for (const suffix of ['', '-journal', '-wal', '-shm'])
        rmSync(`${file}${suffix}`, { force: true })
      return new ConversationIndex(openCurrent(file))
    }
  }

  replace(sessionId: string, items: readonly ChatItem[], indexedAt = Date.now()): void {
    if (this.closed) return
    const insert = this.db.prepare(
      'INSERT INTO entries (session_id, item_id, speaker, at, text) VALUES (?, ?, ?, ?, ?)'
    )
    this.db.exec('BEGIN')
    try {
      this.db.prepare('DELETE FROM sessions WHERE id = ?').run(sessionId)
      this.db
        .prepare('INSERT INTO sessions (id, indexed_at) VALUES (?, ?)')
        .run(sessionId, indexedAt)
      for (const entry of indexedEntries(items))
        insert.run(sessionId, entry.itemId, entry.speaker, entry.at, entry.text.normalize('NFD'))
      this.db.exec('COMMIT')
    } catch (error) {
      if (this.db.isTransaction) this.db.exec('ROLLBACK')
      throw error
    }
  }

  remove(sessionId: string): void {
    if (this.closed) return
    this.db.prepare('DELETE FROM sessions WHERE id = ?').run(sessionId)
  }

  // Indexes what changed while Moly was not saving through the index, one session per tick so a
  // long history never holds the main thread; drops sessions gone from the state or the disk.
  async catchUp(liveIds: () => ReadonlySet<string>, transcripts: SavedTranscripts): Promise<void> {
    if (this.closed) return
    const indexed = new Map(
      this.db
        .prepare('SELECT id, indexed_at FROM sessions')
        .all()
        .map((row) => [String(row['id']), Number(row['indexed_at'])])
    )
    const live = liveIds()
    for (const id of indexed.keys()) if (!live.has(id)) this.remove(id)
    for (const id of live) {
      await setImmediate()
      if (this.closed) return
      try {
        await this.catchUpSession(id, indexed.get(id), liveIds, transcripts)
      } catch (error) {
        console.error('Indexing a conversation failed', messageOf(error))
      }
    }
  }

  search(state: AppState, query: ConversationSearch): ConversationPage {
    if (!Number.isSafeInteger(query.limit) || query.limit < 1)
      throw new Error(t('errors.conversationLimitInvalid'))
    const pages = [query.spaceId, query.sessionId ?? null, query.order, query.text]
    const offset = query.cursor === undefined ? 0 : decodeCursor(query.cursor, pages)
    if (offset === null) throw new ConversationCursorError()
    const match = matchExpression(query.text)
    const inSpace = sessionsInSpace(state, query.spaceId).map(({ id }) => id)
    const scope =
      query.sessionId === undefined ? inSpace : inSpace.filter((id) => id === query.sessionId)
    if (this.closed || match === null || !scope.length) return { matches: [], cursor: null }
    const order =
      query.order === 'relevant'
        ? 'bm25(entries_text), entries.id DESC'
        : 'entries.at IS NULL, entries.at DESC, entries.id DESC'
    const marker = randomUUID()
    const rows = this.db
      .prepare(
        `SELECT entries.session_id, entries.item_id, entries.speaker, entries.at,
           snippet(entries_text, 0, ?, ?, '…', 16) AS snippet
         FROM entries_text JOIN entries ON entries.id = entries_text.rowid
         WHERE entries_text MATCH ? AND entries.session_id IN (SELECT value FROM json_each(?))
         ORDER BY ${order} LIMIT ? OFFSET ?`
      )
      .all(marker, marker, match, JSON.stringify(scope), query.limit + 1, offset)
    const matches = rows.slice(0, query.limit).map((row) => ({
      sessionId: String(row['session_id']),
      itemId: String(row['item_id']),
      speaker: row['speaker'] === 'agent' ? ('agent' as const) : ('user' as const),
      at: row['at'] === null ? null : Number(row['at']),
      segments: String(row['snippet'])
        .split(marker)
        .map((text, index) => ({
          text: text.normalize('NFC'),
          match: index % 2 === 1
        }))
    }))
    const next = rows.length > query.limit ? encodeCursor(offset + query.limit, pages) : null
    return { matches, cursor: next }
  }

  close(): void {
    if (this.closed) return
    this.closed = true
    this.db.close()
  }

  private async catchUpSession(
    id: string,
    indexedAt: number | undefined,
    liveIds: () => ReadonlySet<string>,
    transcripts: SavedTranscripts
  ): Promise<void> {
    const savedAt = await transcripts.savedAt(id)
    if (savedAt === null) {
      if (indexedAt !== undefined) this.remove(id)
      return
    }
    if (savedAt <= (indexedAt ?? -1)) return
    const items = await transcripts.read(id)
    // A save or removal may have landed while the transcript was read; it already wins.
    if (!items || this.closed || !liveIds().has(id) || savedAt <= (this.indexedAt(id) ?? -1)) return
    this.replace(id, items, savedAt)
  }

  private indexedAt(sessionId: string): number | null {
    const row = this.db.prepare('SELECT indexed_at FROM sessions WHERE id = ?').get(sessionId)
    return row ? Number(row['indexed_at']) : null
  }
}

// Throws when the file is unreadable or written by another format, so open() can start it over.
function openCurrent(file: string): DatabaseSync {
  closeSync(openSync(file, 'a', 0o600))
  chmodSync(file, 0o600)
  const db = new DatabaseSync(file)
  try {
    db.exec('PRAGMA foreign_keys = ON')
    const version = Number(db.prepare('PRAGMA user_version').get()?.['user_version'])
    if (version === FORMAT_VERSION) {
      db.prepare('SELECT 1 FROM entries_text LIMIT 1').all()
      return db
    }
    const tables = db.prepare('SELECT count(*) AS n FROM sqlite_schema').get()
    if (version !== 0 || Number(tables?.['n']) !== 0) throw new Error('Index format changed')
    db.exec(`BEGIN; ${SCHEMA} PRAGMA user_version = ${FORMAT_VERSION}; COMMIT;`)
    return db
  } catch (error) {
    db.close()
    throw error
  }
}

// Moly runs without search rather than refusing to start over its index.
export function openConversationIndex(file: string): ConversationIndex | undefined {
  try {
    return ConversationIndex.open(file)
  } catch (error) {
    console.error('Opening the conversation index failed', messageOf(error))
    return undefined
  }
}
