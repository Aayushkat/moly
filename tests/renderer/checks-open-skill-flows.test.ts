// @vitest-environment jsdom
import { act, createElement } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { defaultState } from '../../src/main/store'
import { AutopilotAndChecks } from '../../src/renderer/src/components/OrchestratorSettings'
import { newOrchestrator } from '../../src/shared/orchestrator/state'
import type { SkillsSnapshot } from '../../src/shared/types'
import { useMoly } from '../../src/renderer/src/store'
import { button, click, flush, mockMoly, render, stubResizeObserver } from '../fixtures/dom'

const skills: SkillsSnapshot = {
  presets: [],
  skillFlows: [
    { id: 'build', name: 'Build flow', skills: ['lean-review'], kind: 'code' },
    { id: 'plan', name: 'Plan review', skills: ['grilling'], kind: 'plan' }
  ],
  packs: [],
  packErrors: [],
  scopes: [],
  skills: []
}

beforeEach(() => {
  stubResizeObserver()
  mockMoly({ readSkills: async () => skills })
  useMoly.setState({ ...useMoly.getInitialState(), skillsPage: 'library' }, true)
})
afterEach(() => act(() => useMoly.setState(useMoly.getInitialState(), true)))

it('opens the Review presets page from Edit in Skill Manager', async () => {
  const { container } = render(
    createElement(AutopilotAndChecks, {
      orchestrator: newOrchestrator('p', []),
      state: defaultState()
    })
  )
  await flush()
  await click(button(container, 'Edit in Skill Manager'))
  expect(useMoly.getState().settingsView).toBe('config')
  expect(useMoly.getState().skillsPage).toBe('flows')
})

it('offers Run all tests in the settings and saves the choice', async () => {
  const changeOrchestratorSettings = vi.fn(async () => {})
  mockMoly({ changeOrchestratorSettings })
  const { container } = render(
    createElement(AutopilotAndChecks, {
      orchestrator: newOrchestrator('p', []),
      state: defaultState()
    })
  )
  await flush()
  const menu = button(container, 'Run all tests')
  expect(menu.textContent).toBe('When the work stops and every 10 tasks')
  await click(menu)
  await click(button(container, 'When the work stops'))
  expect(changeOrchestratorSettings).toHaveBeenCalledWith('p', { runAllTests: 'stops' })
})

it('offers Re-check after fixes only while tasks are checked, and saves the choice', async () => {
  const changeOrchestratorSettings = vi.fn(async () => {})
  mockMoly({ readSkills: async () => skills, changeOrchestratorSettings })
  const orchestrator = newOrchestrator('p', [])
  const unchecked = render(
    createElement(AutopilotAndChecks, { orchestrator, state: defaultState() })
  )
  await flush()
  expect(() => button(unchecked.container, 'Re-check after fixes')).toThrow()
  const { container } = render(
    createElement(AutopilotAndChecks, {
      orchestrator: {
        ...orchestrator,
        settings: { ...orchestrator.settings, taskChecks: 'Build flow' }
      },
      state: defaultState()
    })
  )
  await flush()
  const menu = button(container, 'Re-check after fixes')
  expect(menu.textContent).toBe('Changes only')
  await click(menu)
  await click(button(container, 'Full'))
  expect(changeOrchestratorSettings).toHaveBeenCalledWith('p', { recheckAfterFixes: 'full' })
})
