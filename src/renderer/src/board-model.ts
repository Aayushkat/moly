import { sessionBackgroundRunning } from './background-count'
import { sessionGlyph } from './glyphs'
import { isLiveSession } from '../../shared/sessions'
import { sidebarItems } from '../../shared/sidebar-order'
import { removalUnfinished } from '../../shared/sessions'
import type {
  AgentKind,
  ConversationResult,
  BackgroundItem,
  AppState,
  PermissionRequest,
  Project,
  QuickReplyState,
  Session,
  SessionStatus,
  Space
} from '../../shared/types'

import type { OrchestratorState } from '../../shared/orchestrator/state'
import { t } from './strings/t'
import { agentName } from './format'
import { ledWork, type LedWork } from './board-orchestrators'
import { orderNeedsYou, type NeedsYou } from './needs-you'

export type SpaceTagData = Pick<Space, 'id' | 'name' | 'color' | 'icon'>

export interface BoardCard {
  name: string
  removing: boolean
  space: SpaceTagData
  sessionId: string
  agent: AgentKind
  status: SessionStatus
  paused: boolean
  needsYou: boolean
  backgroundRunning: number
  done: boolean
  lastLine: string
  lastActiveAt: string
  // The orchestrator's conversation or a task's builder: the orchestrator's group and cards on the
  // Board show it instead.
  led: boolean
}

export interface BoardLane {
  space: SpaceTagData
  taskId: string
  cleanable: boolean
  title: string
  cards: BoardCard[]
}

export interface BoardModel {
  lanes: BoardLane[]
  needsYou: NeedsYou[]
  led: LedWork
}

const IDLE_URGENCY = 5
// From here the context bar warns and the session header emphasises Compact.
export const CONTEXT_WARN_FROM = 0.8

export function isDone(session: Pick<Session, 'status' | 'unread'>): boolean {
  return session.status === 'idle' && session.unread
}

export function contextOf({ context }: Pick<Session, 'context'>): number | null {
  return context && context.size > 0 ? context.used / context.size : null
}

function urgency(card: BoardCard): number {
  if (card.needsYou || (card.status === 'error' && !card.paused)) return 0
  if (card.paused) return 1
  if (card.done) return 2
  if (card.status === 'queued') return 4
  return card.status === 'running' || card.backgroundRunning > 0 ? 3 : IDLE_URGENCY
}

function laneUrgency(lane: BoardLane): number {
  return Math.min(IDLE_URGENCY, ...lane.cards.map(urgency))
}

type QuickReplies = Record<string, QuickReplyState>

// A question that waits for an answer: one the agent asked with its question tool, or one it ended
// its turn on that Moly offers replies for.
export function pendingQuestion(
  sessionId: string,
  quickReplies: QuickReplies
): QuickReplyState | undefined {
  const state = quickReplies[sessionId]
  return state && !state.loading && (state.question || state.kind === 'native') ? state : undefined
}

export function sessionNeedsYou(
  session: Session,
  requests: PermissionRequest[],
  quickReplies: QuickReplies
): boolean {
  return (
    requests.some((request) => request.sessionId === session.id) ||
    Boolean(session.operatorWait?.reason) ||
    Boolean(quickReplies[session.id]?.restored) ||
    pendingQuestion(session.id, quickReplies) !== undefined
  )
}

export interface SessionMark {
  status: SessionStatus
  paused: boolean
  needsYou: boolean
  done: boolean
  backgroundRunning: number
}

export function sessionMark(
  session: Session,
  sessions: Session[],
  live: {
    requests: PermissionRequest[]
    quickReplies: QuickReplies
    background: Record<string, BackgroundItem[]>
  }
): SessionMark {
  return {
    status: session.status,
    paused: session.pausedUntil !== null,
    needsYou: sessionNeedsYou(session, live.requests, live.quickReplies),
    done: isDone(session),
    backgroundRunning: sessionBackgroundRunning(
      session.id,
      sessions,
      live.background,
      live.requests
    )
  }
}

function cardOf(
  session: Session,
  requests: PermissionRequest[],
  live: Parameters<typeof boardModel>[1],
  space: SpaceTagData,
  mark: SessionMark,
  led: boolean
): BoardCard {
  const question = pendingQuestion(session.id, live.quickReplies)?.question
  return {
    ...mark,
    space,
    sessionId: session.id,
    name: session.name,
    agent: session.agent,
    removing: session.removing,
    paused: !session.removing && mark.paused,
    done: !session.removing && mark.done,
    lastLine: session.removing
      ? t(removalUnfinished(session) ? 'remove.unfinished' : 'remove.removing')
      : requests[0]?.title ||
        session.operatorWait?.reason ||
        question ||
        (live.lastLine[session.id] ?? ''),
    lastActiveAt: session.lastActiveAt,
    led
  }
}

export function boardModel(
  state: AppState,
  live: {
    requests: PermissionRequest[]
    quickReplies: QuickReplies
    lastLine: Record<string, string>
    background: Record<string, BackgroundItem[]>
    orchestrators: Record<string, OrchestratorState>
  }
): BoardModel {
  const board: BoardModel = {
    lanes: [],
    needsYou: [],
    led: ledWork(state, live.orchestrators)
  }
  const projectsById = new Map(state.projects.map((project) => [project.id, project]))
  const spacesById = new Map(state.spaces.map((space) => [space.id, space]))
  const sessionsByTaskId = Map.groupBy(
    state.sessions.filter((session) => isLiveSession(session, { includeRemoving: true })),
    (session) => session.taskId
  )
  const requestsBySessionId = Map.groupBy(live.requests, (request) => request.sessionId)
  for (const task of state.tasks) {
    const project = projectsById.get(task.projectId)
    const owner = project && spacesById.get(project.spaceId)
    if (!owner) continue
    const space = { id: owner.id, name: owner.name, color: owner.color, icon: owner.icon }
    const cards = (sessionsByTaskId.get(task.id) ?? []).map((session) => {
      // The orchestrator's own cards say when a builder stops, and ask its questions.
      const builder = session.id === task.builderSessionId
      const led = builder || task.orchestratorHome === true
      const silent = session.removing || board.led.asking.has(session.id)
      const pending = session.removing ? [] : (requestsBySessionId.get(session.id) ?? [])
      const ask = (kind: NeedsYou['kind'], title: string): void => {
        board.needsYou.push({
          kind,
          space,
          sessionId: session.id,
          requestId: null,
          title,
          since: session.lastActiveAt
        })
      }
      const wait = silent ? undefined : session.operatorWait?.reason
      const question = silent ? undefined : pendingQuestion(session.id, live.quickReplies)
      if (pending.length > 0) {
        board.needsYou.push(
          ...pending.map((request) => ({
            kind: 'permission' as const,
            space,
            sessionId: session.id,
            requestId: request.requestId,
            title: request.title,
            since: request.askedAt
          }))
        )
      } else if (question || wait) ask('question', question?.question || wait || '')
      else if (session.status === 'error' && session.pausedUntil === null) {
        if (!builder) ask('stopped', task.title)
      } else if (!session.removing && !led && isDone(session)) ask('finished', task.title)
      return cardOf(session, pending, live, space, sessionMark(session, state.sessions, live), led)
    })
    const policy = project.overrides.mergePolicy ?? state.settings.mergePolicy
    board.lanes.push({
      cleanable: policy === 'pr' || policy === 'pr-auto',
      space,
      taskId: task.id,
      title: task.title,
      cards
    })
  }
  board.lanes.sort((a, b) => laneUrgency(a) - laneUrgency(b))
  board.needsYou = orderNeedsYou(board.needsYou)
  return board
}

// What a project's rail monogram marks: a request waiting for you first, then a stopped session.
export function projectAttention(
  state: AppState,
  requests: PermissionRequest[],
  quickReplies: QuickReplies,
  projectId: string
): 'waiting' | 'error' | null {
  const taskIds = new Set(
    state.tasks.filter((task) => task.projectId === projectId).map(({ id }) => id)
  )
  const sessions = state.sessions.filter(
    (session) => taskIds.has(session.taskId) && isLiveSession(session, { includeRemoving: true })
  )
  if (sessions.some((session) => sessionNeedsYou(session, requests, quickReplies))) {
    return 'waiting'
  }
  return sessions.some(({ status, pausedUntil }) => status === 'error' && pausedUntil === null)
    ? 'error'
    : null
}

export function spaceAttention(
  state: AppState,
  requests: PermissionRequest[],
  quickReplies: QuickReplies,
  spaceId: string,
  background: Record<string, BackgroundItem[]>
): 'waiting' | 'error' | 'running' | null {
  const projects = state.projects.filter((project) => project.spaceId === spaceId)
  const attention = projects.map((project) =>
    projectAttention(state, requests, quickReplies, project.id)
  )
  if (attention.includes('waiting')) return 'waiting'
  if (attention.includes('error')) return 'error'
  const projectIds = new Set(projects.map(({ id }) => id))
  const taskIds = new Set(
    state.tasks.filter((task) => projectIds.has(task.projectId)).map(({ id }) => id)
  )
  const sessions = state.sessions.filter(
    (session) => taskIds.has(session.taskId) && isLiveSession(session)
  )
  return sessions.some(
    (session) =>
      sessionGlyph(sessionMark(session, state.sessions, { requests, quickReplies, background })) ===
      'running'
  )
    ? 'running'
    : null
}

export function needsAttention(
  status: ReturnType<typeof spaceAttention>
): status is 'waiting' | 'error' {
  return status === 'waiting' || status === 'error'
}

// A session that waits for you is still running, but it counts once, as waiting.
function isWorking(card: BoardCard): boolean {
  return card.status === 'running' && !card.needsYou
}

export interface PaletteRow {
  kind: 'needs-you' | 'session' | 'space' | 'project' | 'task' | 'action'
  id: string
  label: string
}

export interface ConversationRow extends ConversationResult {
  kind: 'conversation'
  id: string
  label: string
  session: Session
}

export function paletteSessionLabel(state: AppState, session: Session): string {
  return t(session.archivedAt ? 'palette.archivedSession' : 'palette.session', {
    agent: agentName(session.agent),
    task: state.tasks.find((task) => task.id === session.taskId)?.title ?? ''
  })
}

export function conversationRows(
  state: AppState,
  matches: ConversationResult[]
): ConversationRow[] {
  return matches.flatMap((match): ConversationRow[] => {
    const session = state.sessions.find(
      (session) => session.id === match.sessionId && !session.supersededBy
    )
    return session
      ? [
          {
            ...match,
            kind: 'conversation',
            id: `${match.sessionId}:${match.itemId}`,
            label: [session.name, paletteSessionLabel(state, session)].filter(Boolean).join(' · '),
            session
          }
        ]
      : []
  })
}

export function newTaskProjectId(state: AppState, selectedSpaceId: string | null): string {
  const spaceId = selectedSpaceId ?? sidebarItems(state.spaces)[0]?.id
  return (
    (state.projects.find((project) => project.spaceId === spaceId) ?? state.projects[0])?.id ?? ''
  )
}

// Same-named projects in one space are told apart by the shortest end of their parent path that differs.
export function projectFolder(state: AppState, project: Project): string {
  const twins = state.projects.filter(
    (other) =>
      other.id !== project.id && other.spaceId === project.spaceId && other.name === project.name
  )
  if (twins.length === 0) return ''
  const parents = (path: string): string[] => path.split('/').slice(0, -1)
  const own = parents(project.repoPath)
  for (let depth = 1; depth < own.length; depth++) {
    const end = own.slice(-depth).join('/')
    if (!twins.some((twin) => parents(twin.repoPath).slice(-depth).join('/') === end))
      return `${end}/`
  }
  return `${own.join('/')}/`
}

export function projectName(state: AppState, project: Project): string {
  return `${projectFolder(state, project)}${project.name}`
}

export function projectLabel(state: AppState, project: Project): string {
  const space = state.spaces.find((space) => space.id === project.spaceId)
  const name = projectName(state, project)
  return state.spaces.length > 1 && space
    ? t('newTask.projectInSpace', { project: name, space: space.name })
    : name
}

export function paletteModel(state: AppState, board: BoardModel, query: string): PaletteRow[] {
  const search = query.trim().toLowerCase()
  if (search.startsWith('>')) {
    return (['newTask', 'newSession', 'settings', 'toggleSidebar', 'appearance'] as const)
      .map((id) => ({ kind: 'action' as const, id, label: t(`palette.${id}`) }))
      .filter((row) => row.label.toLowerCase().includes(search.slice(1).trim()))
  }
  const sessions: PaletteRow[] = [...state.sessions]
    .filter((session) => !session.supersededBy)
    .sort((a, b) => b.lastActiveAt.localeCompare(a.lastActiveAt))
    .map((session) => ({
      kind: 'session',
      id: session.id,
      label: paletteSessionLabel(state, session)
    }))
  const attention: PaletteRow[] = board.needsYou.map((row) => ({
    kind: 'needs-you',
    id: row.requestId ?? row.sessionId,
    label: row.title
  }))
  if (!search) return [...attention, ...sessions]
  return [
    ...attention,
    ...state.spaces
      .filter((space) => !space.hidden)
      .map((space) => ({ kind: 'space' as const, id: space.id, label: space.name })),
    ...state.projects.map((project) => ({
      kind: 'project' as const,
      id: project.id,
      label: projectName(state, project)
    })),
    ...state.tasks.map((task) => ({ kind: 'task' as const, id: task.id, label: task.title })),
    ...sessions
  ].filter((row) => row.label.toLowerCase().includes(search))
}

export function mostUrgentSession(model: BoardModel): string | null {
  const waiting = model.needsYou.filter((row) => row.kind !== 'finished')
  const attention = waiting.find((row) => row.requestId !== null) ?? waiting[0]
  if (attention) return attention.sessionId
  const cards = model.lanes.flatMap((lane) => lane.cards)
  return (
    (cards.find((card) => card.paused) ?? cards.find((card) => card.done) ?? cards.find(isWorking))
      ?.sessionId ?? null
  )
}
