// @vitest-environment jsdom
import { createElement } from 'react'
import { beforeEach, expect, it, vi } from 'vitest'
import { defaultState } from '../../src/main/store'
import { OrchestratorTasks } from '../../src/renderer/src/components/OrchestratorTasks'
import {
  newOrchestrator,
  type OrchestratorGoal,
  type OrchestratorTask
} from '../../src/shared/orchestrator/state'
import { button, click, flush, mockMoly, render } from '../fixtures/dom'
import { TASK_PLAN } from '../fixtures/orchestrator'

const LINE = 'Настройки больше не забывают выбранную тему'
const DETAILS = 'Она откроет доску только для чтения.'
const TICKET_TITLE = 'Settings forget the chosen theme'

const goal = (patch: Partial<OrchestratorGoal> = {}): OrchestratorGoal => ({
  id: 'g',
  text: TICKET_TITLE,
  source: {
    kind: 'ticket',
    ticket: { provider: 'linear', id: 'ENG-601', title: TICKET_TITLE, url: 'https://x/601' }
  },
  urgent: true,
  addedAt: '2026-11-18T09:00:00.000Z',
  plan: { state: 'planned' },
  plainSummary: { line: LINE, details: DETAILS },
  ...patch
})

const task = (id: string, patch: Partial<OrchestratorTask> = {}): OrchestratorTask => ({
  id,
  goalId: 'g',
  title: `Task ${id}`,
  dependsOn: [],
  molyTaskId: null,
  step: 'building',
  status: 'running',
  waitsUntil: null,
  ...TASK_PLAN,
  ...patch
})

const openExternal = vi.fn(async () => {})

async function opened(g: OrchestratorGoal): Promise<HTMLElement> {
  const { container } = render(
    createElement(OrchestratorTasks, {
      state: defaultState(),
      orchestrator: {
        ...newOrchestrator('p', []),
        goals: [g],
        tasks: [task('a', { step: 'merged', status: 'idle' }), task('b')]
      },
      shown: null,
      openTaskId: null,
      onToggleTask: () => {},
      onTalk: () => {},
      onSettings: () => {}
    })
  )
  await flush()
  await click(button(container, g.plainSummary?.line ?? TICKET_TITLE))
  return container
}

beforeEach(() => {
  openExternal.mockClear()
  mockMoly({ readWorkChecks: async () => ({}), workDestination: async () => null, openExternal })
})

it('leads with the sentence and its details, then the ticket, its key and the link, then the tasks', async () => {
  const container = await opened(goal())
  const view = container.querySelector('article')
  expect(view?.querySelector('h3')?.textContent).toBe(LINE)
  expect(view?.textContent).toContain(DETAILS)
  expect(view?.textContent).toContain('ENG-601')
  expect(view?.textContent).toContain(TICKET_TITLE)
  expect(view?.textContent).toContain('1 of 2 · 1 building')
  expect(view?.querySelector('[aria-label="Urgent"]')).not.toBeNull()
  expect(
    [...(view?.querySelectorAll('li') ?? [])].map((li) => li.getAttribute('aria-label'))
  ).toEqual(['Task a', 'Task b'])
  await click(button(container, 'Open in Linear'))
  expect(openExternal).toHaveBeenCalledWith('https://x/601')
})

it('titles a goal without a summary by its ticket title, once', async () => {
  const container = await opened(goal({ plainSummary: undefined }))
  const view = container.querySelector('article')
  expect(view?.querySelector('h3')?.textContent).toBe(TICKET_TITLE)
  expect(view?.textContent?.split(TICKET_TITLE)).toHaveLength(2)
})

it('shows a goal that is not from a ticket without a ticket line', async () => {
  const container = await opened(
    goal({ source: { kind: 'words' }, text: 'Make it faster', urgent: false })
  )
  const view = container.querySelector('article')
  expect(view?.textContent).not.toContain('Open in Linear')
  expect(view?.querySelector('[aria-label="Urgent"]')).toBeNull()
})

it('goes back to the list', async () => {
  const container = await opened(goal())
  await click(button(container, 'Tasks'))
  expect(container.querySelector('article')).toBeNull()
  expect(container.querySelector(`li[aria-label="${LINE}"]`)).not.toBeNull()
})

it('closes the opened goal when a task is shown, even the one shown before', async () => {
  const orchestrator = {
    ...newOrchestrator('p', []),
    goals: [goal()],
    tasks: [task('a'), task('b')]
  }
  const props = {
    state: defaultState(),
    orchestrator,
    shown: null,
    openTaskId: null,
    onToggleTask: () => {},
    onTalk: () => {},
    onSettings: () => {}
  }
  const { container, rerender } = render(createElement(OrchestratorTasks, props))
  await flush()
  await click(button(container, LINE))
  expect(container.querySelector('article')).not.toBeNull()
  rerender(createElement(OrchestratorTasks, { ...props, shown: { taskId: 'b' } }))
  expect(container.querySelector('article')).toBeNull()
  await click(button(container, LINE))
  rerender(createElement(OrchestratorTasks, { ...props, shown: { taskId: 'b' } }))
  expect(container.querySelector('article')).toBeNull()
})
