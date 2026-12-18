// @vitest-environment jsdom
import { createElement } from 'react'
import { beforeEach, expect, it } from 'vitest'
import { defaultState } from '../../src/main/store'
import { CheckRounds } from '../../src/renderer/src/components/OrchestratorCheckRounds'
import { OrchestratorTasks } from '../../src/renderer/src/components/OrchestratorTasks'
import type { CheckRound } from '../../src/renderer/src/orchestrator-checks'
import { t } from '../../src/renderer/src/strings/t'
import { newOrchestrator, type OrchestratorTask } from '../../src/shared/orchestrator/state'
import type { AppState, WorkItem } from '../../src/shared/types'
import { button, click, flush, get, mockMoly, render } from '../fixtures/dom'
import { TASK_PLAN } from '../fixtures/orchestrator'
import { sessionOf, taskOf } from '../fixtures/session'
import { doneItem, workOf } from '../fixtures/work-item'

const TITLE = 'Add hello'

const round = (number: number, summary: string): CheckRound => ({
  summary: `${t('orchestrator.task.round', { round: number })} · ${summary}`,
  lines: [{ name: 'alpha', glyph: 'done', text: summary }]
})

const ROUND_1 = round(1, '9 remarks · 7 fixed · 1 declined')
const ROUND_2 = round(2, '1 remark')
const ROUND_3 = round(3, 'no remarks')

const roundList = (container: ParentNode, number: number): HTMLUListElement | null =>
  container.querySelector(`ul[aria-label="${t('orchestrator.task.round', { round: number })}"]`)

const expanded = (container: ParentNode, summary: string): string | null =>
  button(container, summary).getAttribute('aria-expanded')

beforeEach(() => {
  mockMoly({ readWorkChecks: async () => ({}) })
})

it('labels every round, opens the latest and folds earlier ones to their totals', async () => {
  const { container } = render(
    createElement(CheckRounds, {
      id: 'checks',
      title: TITLE,
      rounds: [ROUND_1, ROUND_2],
      hidden: false
    })
  )
  expect(expanded(container, ROUND_1.summary)).toBe('false')
  expect(roundList(container, 1)).toBeNull()
  expect(expanded(container, ROUND_2.summary)).toBe('true')
  expect(roundList(container, 2)?.textContent).toBe('alpha1 remark')

  await click(button(container, ROUND_1.summary))
  expect(roundList(container, 1)?.textContent).toBe('alpha9 remarks · 7 fixed · 1 declined')
  await click(button(container, ROUND_2.summary))
  expect(roundList(container, 2)).toBeNull()
})

it('keeps what the author opened or folded once a newer round arrives', async () => {
  const props = { id: 'checks', title: TITLE, hidden: false }
  const { container, rerender } = render(
    createElement(CheckRounds, { ...props, rounds: [ROUND_1, ROUND_2] })
  )
  await click(button(container, ROUND_1.summary))
  rerender(createElement(CheckRounds, { ...props, rounds: [ROUND_1, ROUND_2, ROUND_3] }))
  expect(expanded(container, ROUND_1.summary)).toBe('true')
  expect(expanded(container, ROUND_2.summary)).toBe('false')
  expect(expanded(container, ROUND_3.summary)).toBe('true')
})

function readyTask(): { state: AppState; task: OrchestratorTask } {
  const state = defaultState()
  state.tasks.push(taskOf('m', { projectId: 'p', title: TITLE, builderSessionId: 'b' }))
  const items: WorkItem[] = [
    doneItem({ steps: [{ skill: 'alpha', status: 'passed', findings: 2 }], fixes: 'passed' }),
    doneItem({ id: 'W2', steps: [{ skill: 'alpha', status: 'passed', findings: 1 }] })
  ]
  state.sessions.push(sessionOf('b', { taskId: 'm', work: workOf(items) }))
  const task: OrchestratorTask = {
    id: 't',
    goalId: 'g',
    title: TITLE,
    dependsOn: [],
    molyTaskId: 'm',
    step: 'ready',
    status: 'idle',
    waitsUntil: null,
    ...TASK_PLAN
  }
  return { state, task }
}

it('an opened ready task keeps its rounds under Checking, and the block folds on a click', async () => {
  const { state, task } = readyTask()
  const orchestrator = newOrchestrator('p', [])
  orchestrator.goals.push({
    id: 'g',
    text: TITLE,
    source: { kind: 'words' },
    urgent: false,
    addedAt: '2026-11-18T09:00:00.000Z',
    plan: { state: 'planned' }
  })
  orchestrator.tasks.push(task)
  const { container } = render(
    createElement(OrchestratorTasks, {
      state,
      orchestrator,
      shown: null,
      openTaskId: task.id,
      onToggleTask: () => {},
      onTalk: () => {},
      onSettings: () => {}
    })
  )
  await flush()
  const block = get(
    container,
    `div[aria-label="${t('orchestrator.task.checks', { title: TITLE })}"]`
  )
  const round1 = `${t('orchestrator.task.round', { round: 1 })} · 2 remarks`
  expect(expanded(container, round1)).toBe('false')
  expect(roundList(block, 2)?.textContent).toBe(
    `alpha1 remark${t('orchestrator.task.tests')}${t('orchestrator.task.testsPassed')}`
  )

  await click(button(container, round1))
  const checking = button(container, t('orchestrator.word.checking'))
  expect(checking.getAttribute('aria-expanded')).toBe('true')
  expect(checking.getAttribute('aria-controls')).toBe(block.id)
  await click(checking)
  expect(checking.getAttribute('aria-expanded')).toBe('false')
  expect(block.hidden).toBe(true)
  await click(checking)
  expect(block.hidden).toBe(false)
  expect(expanded(container, round1)).toBe('true')
})
