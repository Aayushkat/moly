// @vitest-environment jsdom
import { act, createElement } from 'react'
import { beforeEach, expect, it, vi } from 'vitest'
import { ReviewerSkillWarning } from '../../src/renderer/src/components/ReviewerSkillWarning'
import { AutopilotAndChecks } from '../../src/renderer/src/components/OrchestratorSettings'
import { newOrchestrator } from '../../src/shared/orchestrator/state'
import type { SkillsSnapshot } from '../../src/shared/types'
import { startState } from '../fixtures/start-accounts'
import { target } from '../fixtures/skills'
import { flush, mockMoly, render, stubResizeObserver } from '../fixtures/dom'

const state = startState()
const snapshot: SkillsSnapshot = {
  presets: [],
  skills: [],
  packs: [],
  packErrors: [],
  skillFlows: [{ id: 'task', name: 'Task', skills: ['clarity-review'], kind: 'code' }],
  scopes: [
    {
      scope: { kind: 'base' },
      label: '',
      targets: [target('c', 'claude', '/skills', { 'clarity-review': 'current' })]
    }
  ]
}
const props = {
  projectId: 'p',
  space: state.spaces[0],
  agent: 'codex' as const,
  checks: { planChecks: null, taskChecks: 'Task' }
}
beforeEach(() => {
  stubResizeObserver()
  mockMoly({ readSkillsCache: async () => snapshot, refreshSkills: async () => snapshot })
})

it('waits for a cold cache to load and shows an icon and named warning', async () => {
  const pending = Promise.withResolvers<SkillsSnapshot>()
  mockMoly({ readSkillsCache: async () => null, readSkills: () => pending.promise })
  const view = render(createElement(ReviewerSkillWarning, props))
  await flush()
  expect(view.container.textContent).toBe('')
  await act(async () => pending.resolve(snapshot))
  expect(view.container.textContent).toBe("Codex can't see clarity-review.")
  expect(view.container.querySelector('svg[aria-hidden="true"]')).not.toBeNull()
  await view.rerender(createElement(ReviewerSkillWarning, { ...props, agent: 'claude' }))
  expect(view.container.textContent).toBe('')
})
it('places the warning below the Who reviews picker', async () => {
  const orchestrator = newOrchestrator('p', [])
  orchestrator.settings.taskChecks = 'Task'
  orchestrator.settings.planChecks = null
  orchestrator.settings.whoReviews.agent = 'codex'
  const view = render(createElement(AutopilotAndChecks, { orchestrator, state }))
  await flush()
  const picker = view.container.querySelector('[aria-label="Who reviews"]')
  expect(picker?.nextElementSibling?.textContent).toBe("Codex can't see clarity-review.")
})
it('reports a load failure without inventing missing skills', async () => {
  mockMoly({
    readSkillsCache: async () => {
      throw new Error('Cannot read skills')
    }
  })
  const view = render(createElement(ReviewerSkillWarning, props))
  await flush()
  expect(view.container.querySelector('[role="alert"]')?.textContent).toContain(
    'Cannot read skills'
  )
  expect(view.container.textContent).not.toContain("can't see")
})

it('shows cached data immediately then replaces stale visibility and check flows', async () => {
  const refresh = Promise.withResolvers<SkillsSnapshot>()
  const refreshSkills = vi.fn(() => refresh.promise)
  mockMoly({ readSkillsCache: async () => snapshot, refreshSkills })
  const view = render(createElement(ReviewerSkillWarning, props))
  await flush()
  expect(refreshSkills).toHaveBeenCalledOnce()
  expect(view.container.textContent).toBe("Codex can't see clarity-review.")
  await act(async () =>
    refresh.resolve({
      ...snapshot,
      skillFlows: [{ id: 'task', name: 'Task', skills: ['new-review'], kind: 'code' }],
      scopes: [
        {
          scope: { kind: 'base' },
          label: '',
          targets: [target('x', 'codex', '/skills', { 'clarity-review': 'current' })]
        }
      ]
    })
  )
  expect(view.container.textContent).toBe("Codex can't see new-review.")
})
