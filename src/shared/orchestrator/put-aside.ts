import type { OrchestratorState, OrchestratorTask, PutAsideWhy } from './state'

export const FORGOTTEN_AFTER_DAYS = 2
const FORGOTTEN_AFTER_MS = FORGOTTEN_AFTER_DAYS * 24 * 60 * 60 * 1000

export function putAsideBy(why: PutAsideWhy): 'author' | 'moly' {
  return why === 'author' || why === 'merge-undone' ? 'author' : 'moly'
}

export function isAuthorAside({
  status,
  putAside
}: Pick<OrchestratorTask, 'status' | 'putAside'>): boolean {
  return status === 'put-aside' && putAsideBy(putAside ?? 'author') === 'author'
}

// What the author put aside more than two days ago, except what was that old when they last chose
// to keep them.
export function forgottenAside(state: OrchestratorState, now: Date): OrchestratorTask[] {
  const keptAt = state.asideKeptAt === null ? null : Date.parse(state.asideKeptAt)
  return state.tasks.filter((task) => {
    if (!isAuthorAside(task) || task.putAsideAt === undefined) return false
    const putAt = Date.parse(task.putAsideAt)
    return (
      now.getTime() - putAt > FORGOTTEN_AFTER_MS &&
      (keptAt === null || keptAt - putAt <= FORGOTTEN_AFTER_MS)
    )
  })
}
