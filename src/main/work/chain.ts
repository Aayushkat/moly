import type { Session } from '../../shared/types'

// Checks files are keyed by the first session of a successor chain, so a handover never renames one.
export function chainOf(session: Pick<Session, 'id' | 'work'>): string {
  return session.work?.chain ?? session.id
}

function chainsInUse(sessions: Pick<Session, 'id' | 'work'>[]): Set<string> {
  return new Set(sessions.map(chainOf))
}

// The chains whose checks file goes with these sessions: no session left continues them.
export function freedChains(
  sessions: Pick<Session, 'id' | 'work'>[],
  removed: ReadonlySet<string>
): string[] {
  const kept = chainsInUse(sessions.filter(({ id }) => !removed.has(id)))
  return [...new Set(sessions.filter(({ id }) => removed.has(id)).map(chainOf))].filter(
    (chain) => !kept.has(chain)
  )
}

export function orphanChains(files: string[], sessions: Pick<Session, 'id' | 'work'>[]): string[] {
  const inUse = chainsInUse(sessions)
  return files.filter((chain) => !inUse.has(chain))
}

// A successor continues its predecessor's flow and work items and writes to the same checks file;
// a checker's successor goes on checking the same step.
export function carriedWork(
  predecessor: Pick<Session, 'id' | 'skillFlow' | 'work' | 'checker'>
): Pick<Session, 'skillFlow' | 'work' | 'checker'> {
  return {
    ...(predecessor.skillFlow ? { skillFlow: structuredClone(predecessor.skillFlow) } : {}),
    ...(predecessor.work ? { work: structuredClone(predecessor.work) } : {}),
    ...(predecessor.checker ? { checker: structuredClone(predecessor.checker) } : {})
  }
}
