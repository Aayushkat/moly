// @vitest-environment jsdom
import { createElement } from 'react'
import { beforeEach, expect, it } from 'vitest'
import { defaultState } from '../../src/main/store'
import { OrchestratorTasks } from '../../src/renderer/src/components/OrchestratorTasks'
import { usdLabel } from '../../src/renderer/src/format'
import { newOrchestrator, type OrchestratorState } from '../../src/shared/orchestrator/state'
import type { AppState } from '../../src/shared/types'
import { flush, mockMoly, render } from '../fixtures/dom'
import { TASK_PLAN } from '../fixtures/orchestrator'
import { sessionOf, taskOf } from '../fixtures/session'

const TITLE = 'Add hello'
const SPENT = usdLabel(1.86)

function costedTask(showCost: boolean): { state: AppState; orchestrator: OrchestratorState } {
  const state = defaultState()
  state.tasks.push(taskOf('m', { projectId: 'p', title: TITLE, builderSessionId: 'b' }))
  state.sessions.push(
    sessionOf('b', {
      taskId: 'm',
      cost: { usd: 1.86, reported: 1.86, day: '2026-11-18', todayUsd: 1.86 }
    })
  )
  const orchestrator = newOrchestrator('p', [])
  orchestrator.settings.showCost = showCost
  orchestrator.goals.push({
    id: 'g',
    text: TITLE,
    source: { kind: 'words' },
    urgent: false,
    addedAt: '2026-11-18T09:00:00.000Z',
    plan: { state: 'planned' }
  })
  orchestrator.tasks.push({
    id: 't',
    goalId: 'g',
    title: TITLE,
    dependsOn: [],
    molyTaskId: 'm',
    step: 'building',
    status: 'running',
    waitsUntil: null,
    ...TASK_PLAN
  })
  return { state, orchestrator }
}

async function rowText(showCost: boolean): Promise<string> {
  const { container } = render(
    createElement(OrchestratorTasks, {
      ...costedTask(showCost),
      shown: null,
      openTaskId: null,
      onToggleTask: () => {},
      onTalk: () => {},
      onSettings: () => {}
    })
  )
  await flush()
  return container.textContent ?? ''
}

beforeEach(() => {
  mockMoly({ readWorkChecks: async () => ({}) })
})

it('a task row shows no cost until the author turns on Show cost', async () => {
  expect(await rowText(false)).not.toContain(SPENT)
  expect(await rowText(true)).toContain(SPENT)
})
