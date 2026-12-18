import { byId } from '../../shared/by-id'
import { tEnglish } from '../../renderer/src/strings/t'
import type { StateStore } from '../store'

// The first turn in a worktree whose downloaded packages Moly deleted asks the agent to install
// them; the hint is given once.
export function installHint(
  store: Pick<StateStore, 'get' | 'update'>,
  sessionId: string
): string[] {
  const state = store.get()
  const taskId = state.sessions.find(({ id }) => id === sessionId)?.taskId
  const task = state.tasks.find(({ id }) => id === taskId)
  if (!task?.packagesFreed) return []
  store.update((draft) => {
    delete byId(draft.tasks, task.id, 'task').packagesFreed
  })
  return [tEnglish('prompts.installPackages')]
}
