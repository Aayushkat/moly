import type { Schedule } from './types'

export const MAX_MISSES = 3
export const MAX_RUNS_PER_DAY = 5

export const SCHEDULE_TIME = /^([01]\d|2[0-3]):([0-5]\d)$/

// Date.getDay() values, Sunday 0.
export function validDays(days: unknown[]): boolean {
  return days.every((day) => Number.isInteger(day) && Number(day) >= 0 && Number(day) <= 6)
}

// The first local time strictly after `after` on one of the schedule's days; null with no days.
export function nextRunAt(schedule: Pick<Schedule, 'days' | 'time'>, after: number): number | null {
  const match = SCHEDULE_TIME.exec(schedule.time)
  if (!match) return null
  const start = new Date(after)
  for (let offset = 0; offset <= 7; offset++) {
    const at = new Date(
      start.getFullYear(),
      start.getMonth(),
      start.getDate() + offset,
      Number(match[1]),
      Number(match[2])
    )
    if (at.getTime() > after && schedule.days.includes(at.getDay())) return at.getTime()
  }
  return null
}

export function sameLocalDay(a: number, b: number): boolean {
  return new Date(a).toDateString() === new Date(b).toDateString()
}
