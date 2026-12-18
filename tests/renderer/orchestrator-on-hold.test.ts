// @vitest-environment jsdom
import { createElement } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { defaultState } from '../../src/main/store'
import { OrchestratorTasks } from '../../src/renderer/src/components/OrchestratorTasks'
import {
  newOrchestrator,
  type OrchestratorGoal,
  type OrchestratorState,
  type OrchestratorTask
} from '../../src/shared/orchestrator/state'
import { button, click, flush, mockMoly, render } from '../fixtures/dom'
import * as hooks from '../../src/renderer/src/hooks'
import { TASK_PLAN } from '../fixtures/orchestrator'

afterEach(() => vi.restoreAllMocks())

const resumeGoal = vi.fn(async () => {})
const resumeAll = vi.fn(async () => {})

beforeEach(() => {
  resumeGoal.mockClear()
  resumeAll.mockClear()
  mockMoly({
    readWorkChecks: async () => ({}),
    workDestination: async () => null,
    resumeOrchestratorGoal: resumeGoal,
    resumeAllOrchestratorGoals: resumeAll
  })
  vi.spyOn(hooks, 'useNow').mockReturnValue(new Date(2026, 10, 19, 12, 0))
})

const goal = (id: string, heldAt?: Date): OrchestratorGoal => ({
  id,
  text: `Goal ${id}`,
  source: {
    kind: 'ticket',
    ticket: { provider: 'linear', id: `ENG-${id}`, title: `Goal ${id}`, url: `https://x/${id}` }
  },
  urgent: false,
  addedAt: '2026-11-18T09:00:00.000Z',
  plan: { state: 'planned' },
  ...(heldAt && { heldAt: heldAt.toISOString() })
})

const task = (
  id: string,
  goalId: string,
  patch: Partial<OrchestratorTask> = {}
): OrchestratorTask => ({
  id,
  goalId,
  title: `Task ${id}`,
  dependsOn: [],
  molyTaskId: null,
  step: 'building',
  status: 'running',
  waitsUntil: null,
  ...TASK_PLAN,
  ...patch
})

function panel(orchestrator: OrchestratorState): HTMLElement {
  return render(
    createElement(OrchestratorTasks, {
      state: defaultState(),
      orchestrator,
      shown: null,
      openTaskId: null,
      onToggleTask: () => {},
      onTalk: () => {},
      onSettings: () => {}
    })
  ).container
}

const board = (goals: OrchestratorGoal[], tasks: OrchestratorTask[]): OrchestratorState => ({
  ...newOrchestrator('p', []),
  goals,
  tasks
})

it('lists held goals apart from Working, each with the paused glyph, since when and Resume', async () => {
  const container = panel(
    board(
      [goal('1'), goal('704', new Date(2026, 10, 19, 10, 42))],
      [
        task('a', '1'),
        task('b', '704', { step: 'merged', status: 'idle' }),
        task('c', '704', { status: 'put-aside', putAside: 'held' }),
        task('d', '704', { step: 'planning', status: 'queued' })
      ]
    )
  )
  await flush()
  const working = container.querySelector('ul[aria-label="Working"]')
  expect(working?.textContent).not.toContain('Goal 704')
  expect(working?.closest('section')?.querySelector('h3')?.textContent).toBe('Working1')
  const held = container.querySelector('ul[aria-label="On hold"] > li[aria-label="Goal 704"]')
  expect(held?.querySelector('svg[aria-label="Paused"]')).not.toBeNull()
  expect(held?.textContent).toContain('ENG-704')
  expect(held?.textContent).toContain('1 of 3 · on hold since 10:42')
  expect(container.querySelector('li[aria-label="Task c"]')).toBeNull()
  expect(() => button(container, 'Resume all')).toThrow()
  await click(button(container, 'Resume Goal 704'))
  expect(resumeGoal).toHaveBeenCalledWith('p', '704')
})

it('resumes every held goal at once with Resume all', async () => {
  const at = new Date(2026, 10, 19, 10, 42)
  const container = panel(board([goal('704', at), goal('705', at)], []))
  await flush()
  expect(container.querySelector('section h3')?.textContent).toContain('On hold2')
  await click(button(container, 'Resume all'))
  expect(resumeAll).toHaveBeenCalledWith('p')
})
