import { dayOf } from '../day'
import type { DaySummary, EventArchive, OrchestratorEvent } from './state'

export const DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/

// One archived event as the file holds it.
export function archiveLine(event: OrchestratorEvent): string {
  return `${JSON.stringify(event)}\n`
}

export function archiveBytes(events: readonly OrchestratorEvent[]): number {
  return new TextEncoder().encode(events.map(archiveLine).join('')).length
}

export function eventDay(event: OrchestratorEvent): string {
  return dayOf(new Date(event.at))
}

// Adds events that left the log to the archive's size and to the summaries of their days.
export function foldIntoArchive(
  archive: EventArchive,
  dropped: readonly OrchestratorEvent[]
): EventArchive {
  const days = new Map(archive.days.map((summary) => [summary.day, { ...summary }]))
  for (const event of dropped) {
    const day = eventDay(event)
    const summary = days.get(day) ?? { day, events: 0, messages: 0, merged: 0, stuck: 0 }
    days.set(day, countEvent(summary, event))
  }
  return {
    bytes: archive.bytes + archiveBytes(dropped),
    days: [...days.values()].sort((a, b) => a.day.localeCompare(b.day))
  }
}

// Whether the event tells of a task reaching main or getting stuck.
export function eventOutcome(event: OrchestratorEvent): 'merged' | 'stuck' | undefined {
  switch (event.type) {
    case 'task-found-merged':
      return 'merged'
    case 'task-step-reached':
      return event.step === 'merged' ? 'merged' : undefined
    case 'task-stuck':
      return 'stuck'
    default:
      return undefined
  }
}

function countEvent(summary: DaySummary, event: OrchestratorEvent): DaySummary {
  const next = { ...summary, events: summary.events + 1 }
  if (event.type === 'question-asked' || event.type === 'question-answered') next.messages += 1
  const outcome = eventOutcome(event)
  if (outcome) next[outcome] += 1
  return next
}

// The archive of a restored board laid on the archive file as it is now: the file already holds
// what the fresh board archived, and the restored board's own overflow goes after it.
export function restoredArchive(
  restored: EventArchive,
  current: EventArchive,
  overflow: readonly OrchestratorEvent[]
): EventArchive {
  const days = new Map(restored.days.map((summary) => [summary.day, { ...summary }]))
  for (const summary of current.days) {
    const sum = days.get(summary.day)
    days.set(
      summary.day,
      sum
        ? {
            day: summary.day,
            events: sum.events + summary.events,
            messages: sum.messages + summary.messages,
            merged: sum.merged + summary.merged,
            stuck: sum.stuck + summary.stuck
          }
        : { ...summary }
    )
  }
  return {
    bytes: current.bytes + archiveBytes(overflow),
    days: [...days.values()].sort((a, b) => a.day.localeCompare(b.day))
  }
}
