// @vitest-environment jsdom
import { createElement } from 'react'
import { beforeEach, expect, it, vi } from 'vitest'
import { defaultState } from '../../src/main/store'
import { AutopilotAndChecks } from '../../src/renderer/src/components/OrchestratorSettings'
import { CostSection } from '../../src/renderer/src/components/CostSection'
import { reduceOrchestrator } from '../../src/shared/orchestrator/reducer'
import { newOrchestrator, type OrchestratorEvent } from '../../src/shared/orchestrator/state'
import { t } from '../../src/renderer/src/strings/t'
import { button, click, flush, mockMoly, render, stubResizeObserver } from '../fixtures/dom'
import { TASK_PLAN } from '../fixtures/orchestrator'

const at = new Date().toISOString()

beforeEach(() => {
  stubResizeObserver()
  mockMoly({
    setOrchestratorLimits: vi.fn(),
    readSkills: async () => ({ skillFlows: [] })
  })
})

function withGoal(): ReturnType<typeof newOrchestrator> {
  const events: OrchestratorEvent[] = [
    {
      type: 'goal-added',
      at,
      goal: { id: 'g', text: 'Ship the thing', source: { kind: 'words' }, urgent: false }
    },
    {
      type: 'tasks-planned',
      at,
      goalId: 'g',
      tasks: [{ id: 'a', title: 'First ticket', dependsOn: [], ...TASK_PLAN }]
    },
    { type: 'task-started', at, taskId: 'a', molyTaskId: 'moly-a' },
    {
      type: 'task-found-merged',
      at,
      taskId: 'a',
      cost: { usd: 2, reported: 2, day: '2000-01-01', todayUsd: 0 }
    }
  ]
  return events.reduce(reduceOrchestrator, newOrchestrator('p', []))
}

it('is folded by default and opens to the toggle, limits, per-goal list and price note', async () => {
  const view = render(
    createElement(CostSection, {
      projectId: 'p',
      orchestrator: withGoal(),
      sessions: [],
      changeSettings: vi.fn()
    })
  )
  const text = (): string => view.container.textContent ?? ''
  expect(text()).toContain(t('orchestrator.costSection.title'))
  expect(text()).not.toContain(t('orchestrator.limits.showCost'))
  expect(text()).not.toContain('Ship the thing')
  await click(button(view.container, t('orchestrator.costSection.show')))
  expect(text()).toContain(t('orchestrator.limits.showCost'))
  expect(text()).toContain(t('orchestrator.limits.perGoal'))
  expect(text()).toContain('Ship the thing')
  expect(text()).toContain('First ticket')
  expect(text()).toContain(t('orchestrator.costSection.tokensNotReported'))
  expect(text()).toContain(t('orchestrator.costSection.note'))
})

it('puts the Cost section last in the orchestrator settings, with nothing about cost above it', async () => {
  const view = render(
    createElement(AutopilotAndChecks, {
      orchestrator: newOrchestrator('p', []),
      state: defaultState()
    })
  )
  await flush()
  const titles = [...view.container.querySelectorAll('h2')].map((h2) => h2.textContent)
  expect(titles.at(-1)).toBe(t('orchestrator.costSection.title'))
  const above = [...view.container.querySelectorAll('section')]
    .slice(0, -1)
    .map((section) => section.textContent ?? '')
    .join(' ')
  expect(above).not.toContain(t('orchestrator.limits.showCost'))
  expect(above).not.toContain(t('orchestrator.limits.perGoal'))
})
