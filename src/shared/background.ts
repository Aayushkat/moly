import { plural, t } from '../renderer/src/strings/t'
import type { BackgroundItem, Session } from './types'

// Running and paused work still holds the agent; every other state, known or new, has ended.
export function isLiveState(state: string): boolean {
  return state === 'running' || state === 'paused'
}

// Main refuses a stop the renderer would not offer.
export function isStoppable(item: BackgroundItem): boolean {
  return item.kind === 'task' && item.canStop && isLiveState(item.state)
}

// Running or waiting to run; such a session can be stopped.
export function sessionWorking({ status }: Pick<Session, 'status'>): boolean {
  return status === 'running' || status === 'queued'
}

const TASK_KINDS = ['shell', 'workflow', 'monitor', 'task'] as const

export function kindLabelOf({ kind, taskType }: BackgroundItem, say: typeof t = t): string {
  if (kind === 'helper') return say('background.kind.helper')
  const known = TASK_KINDS.find((type) => type === taskType)
  return known ? say(`background.kind.${known}`) : (taskType ?? say('background.kind.task'))
}

export function stoppedWork(sessionNames: string[], taskCount: number): string {
  return [
    ...sessionNames.map((name) => t('background.stoppedSession', { name })),
    ...(taskCount > 0 ? [plural('background.taskCount', taskCount)] : [])
  ].join(', ')
}
