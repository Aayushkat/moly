import { tEnglish } from '../../renderer/src/strings/t'
import { shorten } from '../latest-sentence'
import { mergeStuckReason } from './merge-queue'
import { acceptReason, type AcceptReason } from './merging'
import type { OrchestratorState, OrchestratorTask } from './state'

const WAIT_TEXT_MAX = 300

export function authorWaitText(reason: AcceptReason): string {
  return tEnglish(`orchestrator.agent.authorWaits.${reason}`)
}

export type AuthorWait =
  | { task: string; question: string }
  | { task: string; stop: string }
  | { task: string; accept: string }
  | { task: string; stuck: string }

export function stuckReason(task: OrchestratorTask): string | null {
  return task.stuckReason ?? mergeStuckReason(task, tEnglish)
}

export function authorWaits(state: OrchestratorState): AuthorWait[] {
  const stops = state.stops.filter(({ resolution }) => !resolution)
  const waits: AuthorWait[] = [
    ...state.questions
      .filter(({ answer }) => !answer)
      .map(({ taskId, text }) => ({ task: taskId, question: shorten(text, WAIT_TEXT_MAX) })),
    ...stops.map(({ taskId, text }) => ({ task: taskId, stop: shorten(text, WAIT_TEXT_MAX) }))
  ]
  for (const task of state.tasks) {
    if (task.status === 'stuck') {
      const reason = stuckReason(task)
      if (stops.some((stop) => stop.taskId === task.id && stop.text === reason)) continue
      waits.push({
        task: task.id,
        stuck: shorten(reason ?? tEnglish('orchestrator.agent.state.stuck'), WAIT_TEXT_MAX)
      })
    } else if (task.status === 'idle') {
      const reason = acceptReason(state, task)
      if (reason) waits.push({ task: task.id, accept: authorWaitText(reason) })
    }
  }
  return waits
}
