import { isPositiveInteger } from './numbers'

// How many tasks may run at once: a number, or null for Unlimited. null survives JSON where
// Infinity does not.
export type TaskLimit = number | null

export const TASK_LIMIT_NUMBERS = [1, 2, 3, 4, 6, 8, 10]

export function isTaskLimit(value: unknown): value is TaskLimit {
  return value === null || isPositiveInteger(value)
}

// The setting for tasks across this Mac: a limit, or Auto, which follows what the Mac can take.
export type MacLimit = TaskLimit | 'auto'

export function isMacLimit(value: unknown): value is MacLimit {
  return value === 'auto' || isTaskLimit(value)
}

export function resolveMacLimit(limit: MacLimit, autoCeiling: number): TaskLimit {
  return limit === 'auto' ? autoCeiling : limit
}

// Places left under a limit, with Unlimited as no cap at all.
export function placesLeft(limit: TaskLimit, held: number): number {
  return limit === null ? Infinity : limit - held
}
