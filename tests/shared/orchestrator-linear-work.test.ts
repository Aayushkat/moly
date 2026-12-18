import { describe, expect, it } from 'vitest'
import {
  linearTickets,
  withoutWave,
  statusFor,
  takeLimit,
  takenTicketIds,
  type LinearChild,
  type LinearIssue
} from '../../src/shared/orchestrator/linear-work'
import { t } from '../../src/renderer/src/strings/t'
import { newOrchestrator, type OrchestratorGoal } from '../../src/shared/orchestrator/state'

const child = (id: string, type = 'unstarted', name = 'Todo'): LinearChild => ({
  id,
  title: `Title ${id}`,
  url: `https://linear.app/x/issue/${id}`,
  status: { name, type }
})
const issue = (id: string, children: LinearChild[] = [], type = 'unstarted'): LinearIssue => ({
  ...child(id, type),
  children
})
const ids = (tickets: { id: string }[]): string[] => tickets.map(({ id }) => id)

describe('linearTickets', () => {
  it('takes labelled issues in order, as tickets that name the issue', () => {
    expect(linearTickets([issue('M-1'), issue('M-2')], new Set())).toEqual([
      { provider: 'linear', id: 'M-1', title: 'Title M-1', url: 'https://linear.app/x/issue/M-1' },
      { provider: 'linear', id: 'M-2', title: 'Title M-2', url: 'https://linear.app/x/issue/M-2' }
    ])
  })

  it("takes an epic's open children instead of the epic", () => {
    const epic = issue('M-1', [child('M-2'), child('M-3', 'completed', 'Done'), child('M-4')])
    expect(ids(linearTickets([epic, issue('M-5')], new Set()))).toEqual(['M-2', 'M-4', 'M-5'])
  })

  it('never takes a ticket twice, nor one somebody has started', () => {
    const started = issue('M-3', [], 'started')
    expect(ids(linearTickets([issue('M-1'), issue('M-2'), started], new Set(['M-1'])))).toEqual([
      'M-2'
    ])
    expect(ids(linearTickets([issue('M-2'), issue('M-2')], new Set()))).toEqual(['M-2'])
  })
})

describe('takeLimit', () => {
  const goalIn = (planState: 'planning' | 'proposed' | 'planned'): OrchestratorGoal => ({
    id: planState,
    text: planState,
    source: { kind: 'words' },
    urgent: false,
    addedAt: '',
    plan:
      planState === 'planned'
        ? { state: 'planned' }
        : planState === 'planning'
          ? { state: 'planning', plannerSessionId: null }
          : { state: 'proposed', plannerSessionId: null, tasks: [] }
  })

  it('takes nothing when the orchestrator takes only what it is given', () => {
    const state = newOrchestrator('p', [])
    state.settings.takesWorkFrom = 'only-given'
    expect(takeLimit(state, 3)).toBe(0)
  })

  it('takes as many as the free slots that no goal being planned already waits for', () => {
    const state = newOrchestrator('p', [])
    expect(takeLimit(state, 3)).toBe(3)
    state.goals.push(goalIn('planning'), goalIn('proposed'), goalIn('planned'))
    expect(takeLimit(state, 3)).toBe(1)
    state.settings.tasksAtOnce = 1
    expect(takeLimit(state, 3)).toBe(0)
  })
})

describe('takenTicketIds', () => {
  it('lists the Linear tickets goals came from, and no other goal', () => {
    const state = newOrchestrator('p', [])
    const goal = (id: string, source: (typeof state.goals)[number]['source']): void => {
      state.goals.push({
        id,
        text: id,
        source,
        urgent: false,
        addedAt: '',
        plan: { state: 'planned' }
      })
    }
    goal('a', { kind: 'words' })
    goal('b', { kind: 'backlog', itemId: 'M-9' })
    goal('c', { kind: 'ticket', ticket: { provider: 'linear', id: 'M-1', title: '', url: '' } })
    goal('d', { kind: 'ticket', ticket: { provider: 'github', id: '7', title: '', url: '' } })
    expect([...takenTicketIds(state)]).toEqual(['M-1'])
  })
})

describe('statusFor', () => {
  const states = [
    { name: 'Todo', type: 'unstarted' },
    { name: 'Doing', type: 'started' },
    { name: 'In Review', type: 'started' },
    { name: 'In Progress', type: 'started' },
    { name: 'Shipped', type: 'completed' },
    { name: 'Done', type: 'completed' }
  ]

  it('maps the stages to In Progress, In Review and Done', () => {
    expect(statusFor('building', states)?.name).toBe('In Progress')
    expect(statusFor('ready', states)?.name).toBe('In Review')
    expect(statusFor('merged', states)?.name).toBe('Done')
  })

  it('falls back to a status of the right kind, and leaves the ticket be when none fits', () => {
    const plain = [
      { name: 'Todo', type: 'unstarted' },
      { name: 'Doing', type: 'started' },
      { name: 'Shipped', type: 'completed' }
    ]
    expect(statusFor('building', plain)?.name).toBe('Doing')
    expect(statusFor('merged', plain)?.name).toBe('Shipped')
    expect(statusFor('ready', plain)).toBeNull()
    expect(statusFor('building', [])).toBeNull()
  })
})

it('words each comment with the task title and no mention of accounts', () => {
  for (const stage of ['building', 'ready', 'merged'] as const) {
    const text = t(`orchestrator.linear.comment.${stage}`, { title: 'Dark theme' })
    expect(text).toContain('"Dark theme"')
    expect(text).not.toMatch(/account|switch|limit/i)
  }
})

describe('withoutWave', () => {
  it('drops a leading wave prefix', () => {
    expect(withoutWave('W45 · The footer overlaps the status line')).toBe(
      'The footer overlaps the status line'
    )
    expect(withoutWave('W7 ·Footer')).toBe('Footer')
  })

  it('keeps a title without one, or with the wave elsewhere', () => {
    expect(withoutWave('Footer runs into the line')).toBe('Footer runs into the line')
    expect(withoutWave('Fix W45 · Footer')).toBe('Fix W45 · Footer')
    expect(withoutWave('W45 ·')).toBe('W45 ·')
  })
})
