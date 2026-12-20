import { useContext } from 'react'
import type { AgentTurn } from '../../../../shared/checkpoint'
import { recordsTurns } from '../../../../shared/sessions'
import type { Session, Task } from '../../../../shared/types'
import { replyRewind, type ReplyRef, type ReplyRewind } from '../../reply-rewind'
import { useMoly } from '../../store'
import { MediaSession } from './media-session'

const NO_TURNS: AgentTurn[] = []
const NO_SESSIONS: Session[] = []
const NO_TASKS: Task[] = []

export interface RewindTarget {
  rewind: ReplyRewind
  taskId: string
  sessionId: string
  chatName: string
  turnId: string
}

export function useReplyRewind(reply: ReplyRef | null): RewindTarget | null {
  const sessionId = useContext(MediaSession)
  const sessions = useMoly((store) => store.state?.sessions ?? NO_SESSIONS)
  const tasks = useMoly((store) => store.state?.tasks ?? NO_TASKS)
  const turns = useMoly((store) => store.state?.agentTurns ?? NO_TURNS)
  const session = sessions.find(({ id }) => id === sessionId)
  const task = tasks.find(({ id }) => id === session?.taskId)
  if (!reply || !session || !task) return null
  const rewind = replyRewind(
    reply,
    { ...session, recorded: recordsTurns(task, session) },
    sessions.filter((chat) => chat.taskId === task.id),
    turns.filter((turn) => turn.taskId === task.id)
  )
  return {
    rewind,
    taskId: task.id,
    sessionId: session.id,
    chatName: session.name,
    turnId: reply.turnId
  }
}
