import type { SessionWork, WorkItem } from '../../src/shared/types'

export function workItem(patch: Partial<WorkItem> = {}): WorkItem {
  return {
    id: 'W1',
    title: 'Add a dark theme',
    state: 'checking',
    steps: [
      { skill: 'alpha', status: 'passed', findings: 0 },
      { skill: 'beta', status: 'passed', findings: 0 },
      { skill: 'gamma', status: 'waiting', findings: 0 }
    ],
    fixes: 'none',
    counts: { found: 0, outside: 0, applied: 0, rejected: 0 },
    nudges: 0,
    ...patch
  }
}

export function doneItem(patch: Partial<WorkItem> = {}): WorkItem {
  return workItem({
    state: 'done',
    steps: [
      { skill: 'alpha', status: 'passed', findings: 0 },
      { skill: 'beta', status: 'passed', findings: 0 },
      { skill: 'gamma', status: 'passed', findings: 0 }
    ],
    ...patch
  })
}

export function workOf(items: WorkItem[], patch: Partial<SessionWork> = {}): SessionWork {
  return { chain: 's', items, unchecked: [], ...patch }
}
