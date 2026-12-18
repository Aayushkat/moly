import type { OperatorWaitState } from '../../shared/types'
import { splitLines } from '../../shared/lines'
export const STOP_AFTER = 3

export function waitStopped(wait: OperatorWaitState | undefined): boolean {
  return wait?.count === STOP_AFTER
}

export type OperatorWaitEvent =
  { type: 'question' | 'blocked' | 'reply'; text: string } | { type: 'work' }

function normalise(text: string): string {
  return text
    .toLowerCase()
    .replace(/\d+/gu, '#')
    .replace(/[^\p{L}#\s]/gu, '')
    .replace(/\s+/gu, ' ')
    .trim()
}

function similar(left: string, right: string): boolean {
  const a = normalise(left)
  const b = normalise(right)
  if (!a || !b) return false
  const words = new Set(a.split(' '))
  const other = new Set(b.split(' '))
  const shared = [...words].filter((word) => other.has(word)).length
  return shared / new Set([...words, ...other]).size >= 0.9
}

export function operatorWait(
  previous: OperatorWaitState | undefined,
  previousReply: string | undefined,
  event: OperatorWaitEvent
): {
  state: OperatorWaitState | undefined
  previousReply: string | undefined
  action: 'none' | 'signal' | 'stop'
} {
  if (waitStopped(previous)) return { state: previous, previousReply, action: 'none' }
  const state = { count: 0, signalled: false, ...previous }
  if (event.type === 'work') {
    return { state: { ...state, count: 0 }, previousReply: undefined, action: 'none' }
  }
  if (event.type === 'reply') {
    if (!event.text.trim()) return { state: previous, previousReply, action: 'none' }
    const repeated = previousReply !== undefined && similar(previousReply, event.text)
    previousReply = event.text
    if (!repeated) return { state: { ...state, count: 0 }, previousReply, action: 'none' }
    // The first reply is already one of the repeated waits.
    state.count = Math.max(1, state.count)
  }
  state.count = Math.min(STOP_AFTER, state.count + 1)
  state.reason ??= splitLines(event.text.trim())[0].trim().slice(0, 240)
  const action = waitStopped(state) ? 'stop' : state.signalled ? 'none' : 'signal'
  if (action === 'signal') state.signalled = true
  return { state, previousReply, action }
}

export function waitStep(
  action: 'signal' | 'stop',
  facts: {
    pending: boolean
    stopped: boolean
    questionOpen: boolean
    repliesCanAnswer: boolean
    userQueued: boolean
    running: boolean
    canSteer: boolean
    canPauseGoal: boolean
  }
): 'none' | 'drop' | 'pauseGoal' | 'cancel' | 'enqueue' | 'cancelThenEnqueue' | 'steer' {
  if (action === 'stop') return facts.canPauseGoal ? 'pauseGoal' : 'cancel'
  if (!facts.pending || facts.stopped || facts.questionOpen || facts.repliesCanAnswer) return 'none'
  if (facts.userQueued) return 'drop'
  if (!facts.running) return 'enqueue'
  return facts.canSteer ? 'steer' : 'cancelThenEnqueue'
}
