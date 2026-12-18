import { holdsSlot, isQueued } from './queue'
import type { OrchestratorState, OrchestratorTask } from './state'

export interface HoldEffect {
  // The tasks whose builder, check or test run the hold stopped.
  stopped: OrchestratorTask[]
  freedSlots: number
}

export interface ResumeEffect {
  wentOn: OrchestratorTask[]
  // Held tasks of resumed goals still waiting for a free slot.
  waiting: OrchestratorTask[]
}

const isHeld = (task: OrchestratorTask | undefined): boolean => task?.putAside === 'held'

function tasksById(state: OrchestratorState): Map<string, OrchestratorTask> {
  return new Map(state.tasks.map((task) => [task.id, task]))
}

// What holding goals changed, from the state before to the state after.
export function holdEffect(from: OrchestratorState, to: OrchestratorState): HoldEffect {
  const was = tasksById(from)
  const newlyHeld = to.tasks.flatMap((task) => {
    const earlier = was.get(task.id)
    return isHeld(task) && earlier !== undefined && !isHeld(earlier) ? [{ task, earlier }] : []
  })
  return {
    stopped: newlyHeld
      .filter(({ earlier }) => earlier.status === 'running')
      .map(({ task }) => task),
    freedSlots: newlyHeld.filter(({ earlier }) => holdsSlot(earlier)).length
  }
}

// What resuming goals changed. A task that resumes keeps no hold reason once it goes on.
export function resumeEffect(
  from: OrchestratorState,
  to: OrchestratorState,
  goalIds: ReadonlySet<string>
): ResumeEffect {
  const now = tasksById(to)
  const resumed = from.tasks.filter((task) => isHeld(task) && goalIds.has(task.goalId))
  const wentOn: OrchestratorTask[] = []
  const waiting: OrchestratorTask[] = []
  for (const task of resumed) {
    const later = now.get(task.id)
    if (later === undefined) continue
    ;(isHeld(later) ? waiting : wentOn).push(later)
  }
  return { wentOn, waiting }
}

// The queued tasks that started between two states: the work the freed slots went to.
export function startedBetween(from: OrchestratorState, to: OrchestratorState): OrchestratorTask[] {
  const was = tasksById(from)
  return to.tasks.filter((task) => !isQueued(task) && isQueued(was.get(task.id)))
}
