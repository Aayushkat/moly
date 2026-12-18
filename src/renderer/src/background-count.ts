import type { BackgroundItem, PermissionRequest, Session } from '../../shared/types'

export interface SpawnedHelper {
  session: Session
  label: string
  needsYou: boolean
}
export function isActiveHelper({ session, needsYou }: SpawnedHelper): boolean {
  return needsYou || session.status === 'running' || session.status === 'queued'
}

// waiting holds the ids of helpers with an open permission request.
export function isWaiting(item: BackgroundItem, waiting: ReadonlySet<string>): boolean {
  return item.kind === 'helper' && waiting.has(item.id)
}

export function backgroundCounts(
  items: BackgroundItem[],
  waiting: ReadonlySet<string>,
  helpers: SpawnedHelper[]
): { asking: number; sessions: number; tasks: number } {
  let asking = items.filter((item) => isWaiting(item, waiting)).length
  let sessions = 0
  const tasks = items.length - asking
  for (const helper of helpers) {
    if (!isActiveHelper(helper)) continue
    if (helper.needsYou) asking++
    else sessions++
  }
  return { asking, sessions, tasks }
}

export function sessionBackgroundRunning(
  sessionId: string,
  sessions: Session[],
  background: Record<string, BackgroundItem[]>,
  requests: PermissionRequest[]
): number {
  const waiting = new Set(
    requests
      .filter((request) => request.sessionId === sessionId)
      .flatMap(({ helper }) => (helper ? [helper.id] : []))
  )
  const helpers = sessions
    .filter((child) => child.spawnedBySessionId === sessionId)
    .map((session) => ({
      session,
      label: session.name,
      needsYou: requests.some((request) => request.sessionId === session.id)
    }))
  const counts = backgroundCounts(background[sessionId] ?? [], waiting, helpers)
  return counts.sessions + counts.tasks
}
