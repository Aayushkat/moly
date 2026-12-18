import { t } from '../../renderer/src/strings/t'
import type { OrchestratorTask, TaskPull } from './state'

// Where an accepted task goes. Without GitHub, into the project's main on this Mac. With GitHub,
// main follows GitHub only, so the task waits in the ready-to-send branch, or goes to GitHub as a
// pull request of its own when the author asked for one per task.
export const LANDINGS = ['main', 'ready', 'pull'] as const
export type Landing = (typeof LANDINGS)[number]

// How merged tasks are told: one landing they share, unchanged when they needed no code change and
// so went nowhere, or mixed.
export const LANDED = [...LANDINGS, 'unchanged', 'mixed'] as const
export type Landed = (typeof LANDED)[number]

type MergeRecord = Pick<OrchestratorTask, 'merge' | 'pull' | 'onGithub' | 'noChange'>

export const READY_BRANCH = 'ready-to-send'

export function landingOf(o: { github: boolean; sendEachTask: boolean }): Landing {
  if (!o.github) return 'main'
  return o.sendEachTask ? 'pull' : 'ready'
}

// A task whose pull request is open goes on through it, whatever the setting says now.
export function taskLanding(
  o: { github: boolean; sendEachTask: boolean },
  task: { pull?: TaskPull }
): Landing {
  return landingOf({ github: o.github, sendEachTask: o.sendEachTask || task.pull !== undefined })
}

// Where a merged task's work went, read from its record; a ready-to-send task is on GitHub once
// the pull request it was sent in merged there. A task found merged after a restart has no record:
// it was found in main.
export function landedAt(record: MergeRecord): Landing {
  if (record.onGithub) return 'pull'
  if (record.merge) return record.merge.target === READY_BRANCH ? 'ready' : 'main'
  return record.pull ? 'pull' : 'main'
}

// Where a finished task's work went, or that it needed no code change.
export function finishedAt(record: MergeRecord): Landing | 'unchanged' {
  return record.noChange ? 'unchanged' : landedAt(record)
}

// The words for where a landing put the work, filled into sentences as {where}.
export function whereWords(landing: Landed, say: typeof t = t): string {
  return say(`orchestrator.landed.${landing}`)
}

// Tasks that went to different places, as when GitHub was connected mid-goal, are told as mixed;
// tasks that needed no code change are told so only when no task went anywhere.
export function landedAll(records: readonly MergeRecord[]): Landed {
  const all = new Set(records.map(finishedAt))
  if (all.size > 1) all.delete('unchanged')
  const [first = 'main', ...rest] = all
  return rest.length > 0 ? 'mixed' : first
}
