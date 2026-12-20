import { MAX_RECORDS_PER_SESSION, type AgentTurn } from '../../shared/checkpoint'
import { canFork } from '../../shared/sessions'
import type { AgentKind, Session } from '../../shared/types'

export interface ReplyRef {
  turnId: string
  // The agent gave the reply the id a fork names.
  forkable: boolean
  createdAt?: string
  // The reply ends the chat's transcript.
  last: boolean
}

export interface RewindChat {
  id: string
  agent: AgentKind
  status: Session['status']
  // The chat saves restore points: a chat in a task's worktree, not a planner or the orchestrator's home.
  recorded: boolean
}

export type NoPointReason =
  { why: 'failed'; message: string } | { why: 'dropped'; kept: number } | { why: 'none' }

export type RewindNote =
  | { kind: 'running' }
  | { kind: 'busy'; chats: string[] }
  | { kind: 'noPoint'; reason: NoPointReason }
  | { kind: 'undone' }

export interface Restored {
  restoreId: string
  files: number
  at: string
  // Undone replies of this chat after the first one.
  later: number
}

export type Action = 'ready' | 'off'

export interface ReplyRewind {
  // null hides the action.
  restore: Action | null
  fork: Action | null
  files: number | null
  note: RewindNote | null
  restored: Restored | null
}

const HIDDEN: ReplyRewind = { restore: null, fork: null, files: null, note: null, restored: null }

// What the actions under one agent reply offer, and why one is off. A restore puts the files back to
// before the reply; a fork keeps the conversation up to and including it.
export function replyRewind(
  reply: ReplyRef,
  chat: RewindChat,
  taskChats: readonly Pick<Session, 'name' | 'status'>[],
  taskTurns: readonly AgentTurn[]
): ReplyRewind {
  if (!chat.recorded) return HIDDEN
  const record = taskTurns.find((turn) => turn.id === reply.turnId && !turn.restore)
  const running = record ? record.endedAt === null : reply.last && chat.status === 'running'
  const fork: Action | null = !canFork(chat.agent)
    ? null
    : running || !reply.forkable
      ? 'off'
      : 'ready'
  if (running) return { ...HIDDEN, restore: 'off', fork, note: { kind: 'running' } }
  if (record?.revertedAt) {
    return {
      ...HIDDEN,
      fork,
      note: { kind: 'undone' },
      restored: restoredAt(record, chat.id, taskTurns)
    }
  }
  if (!record?.before)
    return {
      ...HIDDEN,
      restore: 'off',
      fork,
      note: { kind: 'noPoint', reason: noPointReason(reply, chat.id, record, taskTurns) }
    }
  const files = record.tooMany ?? record.files.length
  const working = taskChats.filter(({ status }) => status === 'running').map(({ name }) => name)
  if (working.length)
    return { ...HIDDEN, restore: 'off', fork, note: { kind: 'busy', chats: working } }
  return { ...HIDDEN, restore: 'ready', fork, files }
}

function noPointReason(
  reply: ReplyRef,
  chatId: string,
  record: AgentTurn | undefined,
  taskTurns: readonly AgentTurn[]
): NoPointReason {
  if (record?.error) return { why: 'failed', message: record.error }
  const own = taskTurns.filter(
    (turn) => turn.sessionId === chatId && !turn.frontend && !turn.restore
  )
  const oldest = own[0]?.startedAt
  return own.length >= MAX_RECORDS_PER_SESSION &&
    reply.createdAt !== undefined &&
    oldest !== undefined &&
    reply.createdAt < oldest
    ? { why: 'dropped', kept: MAX_RECORDS_PER_SESSION }
    : { why: 'none' }
}

// The banner of a restore that still holds sits under the earliest of this chat's replies it undid.
function restoredAt(
  record: AgentTurn,
  chatId: string,
  taskTurns: readonly AgentTurn[]
): Restored | null {
  const restore = taskTurns.find(
    (turn) => turn.revertedAt === null && turn.restore?.covered.includes(record.id)
  )
  if (!restore?.restore) return null
  const covered = new Set(restore.restore.covered)
  const own = taskTurns
    .filter((turn) => turn.sessionId === chatId && covered.has(turn.id))
    .sort((a, b) => a.startedAt.localeCompare(b.startedAt))
  if (own[0]?.id !== record.id) return null
  return {
    restoreId: restore.id,
    files: restore.files.length,
    at: restore.startedAt,
    later: own.length - 1
  }
}
