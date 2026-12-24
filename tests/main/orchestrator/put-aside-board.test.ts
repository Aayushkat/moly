import { existsSync } from 'node:fs'
import { expect, it, vi } from 'vitest'
import { panelSections } from '../../../src/renderer/src/orchestrator-task-view'
import type { GoalSource } from '../../../src/shared/orchestrator/state'
import { TASK_PLAN } from '../../fixtures/orchestrator'
import { runGit } from '../../fixtures/git'
import { IDENTITY } from '../../fixtures/identity'
import { SHELL_TEST_TIMEOUT_MS } from '../../fixtures/timeouts.mts'
import {
  deps,
  env,
  newWork,
  orchestrators,
  repo,
  setWork,
  withWorkHarness,
  work
} from './work-harness'

withWorkHarness()

it(
  'cleans sixteen leftovers and keeps a ticket task in Needs you after two watcher put-asides',
  async () => {
    const at = '2026-11-19T08:00:00.000Z'
    const later = '2026-11-19T10:00:00.000Z'
    const ticketStates = vi.fn(
      async () => new Map(['ENG-599'].map((id) => [id, { name: 'In Progress', type: 'started' }]))
    )
    setWork(
      newWork({ linear: { ticketStates, readyIssues: async () => [], moveIssue: async () => {} } })
    )
    const groups = [
      { id: 'ENG-575', text: 'Old ticket goal A', count: 5, ticket: true },
      { id: 'ENG-576', text: 'Old ticket goal B', count: 5, ticket: true },
      { id: 'W60', text: 'W60 · Words goal', count: 3, ticket: false },
      { id: 'W61', text: 'W61 · Another words goal', count: 3, ticket: false },
      { id: 'ENG-599', text: 'Sidebar keeps its width', count: 1, ticket: true }
    ]
    const leftovers: { id: string; branch: string; worktreePath: string }[] = []
    for (const group of groups) {
      const source: GoalSource = group.ticket
        ? {
            kind: 'ticket',
            ticket: {
              provider: 'linear',
              id: group.id,
              title: group.text,
              url: `https://linear.app/${IDENTITY.linearWorkspace}/issue/${group.id}`
            }
          }
        : { kind: 'words' }
      orchestrators.dispatch('p', {
        type: 'goal-added',
        at,
        goal: { id: group.id, text: group.text, source, urgent: false }
      })
      const tasks = Array.from({ length: group.count }, (_, index) => ({
        id: `${group.id}-${index}`,
        title: `${group.text} ${index + 1}`,
        dependsOn: [],
        ...TASK_PLAN
      }))
      orchestrators.dispatch('p', { type: 'tasks-planned', at, goalId: group.id, tasks })
      for (const task of tasks) {
        const created = await deps().sessions.createTask({
          projectId: 'p',
          title: task.title,
          agent: 'codex',
          orchestrated: true
        })
        orchestrators.dispatch('p', {
          type: 'task-started',
          at,
          taskId: task.id,
          molyTaskId: created.task.id
        })
        orchestrators.dispatch('p', {
          type: 'task-put-aside',
          at,
          taskId: task.id,
          ...(group.id === 'ENG-599' ? { reason: 'restart-checks' as const } : {})
        })
        if (group.id !== 'ENG-599') leftovers.push({ ...created.task, id: task.id })
      }
    }
    orchestrators.dispatch('p', { type: 'task-resumed', at: later, taskId: 'ENG-599-0' })
    orchestrators.dispatch('p', {
      type: 'task-put-aside',
      at: later,
      taskId: 'ENG-599-0',
      reason: 'restart-checks'
    })
    expect(orchestrators.get('p').tasks).toHaveLength(17)
    for (const key of ['ENG-575', 'ENG-576', 'W60', 'W61'])
      await runGit(
        env,
        repo,
        'commit',
        '--allow-empty',
        '-m',
        `Merge branch '${key.toLowerCase()}-replanned'`
      )

    await work.checkSources(['p'])

    expect(ticketStates).toHaveBeenCalledWith(
      'p',
      expect.arrayContaining(['ENG-575', 'ENG-576', 'ENG-599'])
    )
    const board = orchestrators.get('p')
    expect(board.tasks).toMatchObject([
      {
        id: 'ENG-599-0',
        status: 'put-aside',
        putAside: { reason: 'restart-checks' },
        putAsideAt: later
      }
    ])
    expect(board.tasks).toHaveLength(1)
    for (const leftover of leftovers) {
      expect(existsSync(leftover.worktreePath)).toBe(false)
      expect(await runGit(env, repo, 'branch', '--list', leftover.branch)).toBe('')
    }
    expect(board.log.filter(({ type }) => type === 'leftovers-removed')).toMatchObject([
      { reason: 'in-main', tasks: leftovers.map(({ id }) => ({ taskId: id })) }
    ])
    const sections = panelSections(board, new Date(later))
    expect(sections.needsYou.goals.flatMap(({ items }) => items)).toEqual([
      { task: board.tasks[0], ask: { kind: 'put-aside', reason: 'restart-checks' } }
    ])
    expect(sections.putAside).toEqual([])
    expect(sections.working).toEqual({ plans: [], goals: [] })
  },
  SHELL_TEST_TIMEOUT_MS
)
