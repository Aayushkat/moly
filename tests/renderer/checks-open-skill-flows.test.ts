// @vitest-environment jsdom
import { act, createElement } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { defaultState } from '../../src/main/store'
import { AutopilotAndChecks } from '../../src/renderer/src/components/OrchestratorSettings'
import { SkillsScreen } from '../../src/renderer/src/components/skills/SkillsScreen'
import { newOrchestrator, type OrchestratorSettings } from '../../src/shared/orchestrator/state'
import type { SkillsSnapshot } from '../../src/shared/types'
import { useMoly } from '../../src/renderer/src/store'
import { button, click, flush, get, mockMoly, render, stubResizeObserver } from '../fixtures/dom'

const skills: SkillsSnapshot = {
  presets: [],
  skillFlows: [
    { id: 'build', name: 'Build flow', skills: ['lean-review'] },
    { id: 'plan', name: 'Plan review', skills: ['grilling'] }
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

async function editInSkillManager(
  checks: Pick<OrchestratorSettings, 'planChecks' | 'taskChecks'>
): Promise<HTMLElement> {
  const orchestrator = newOrchestrator('p', [])
  const settings = render(
    createElement(AutopilotAndChecks, {
      orchestrator: { ...orchestrator, settings: { ...orchestrator.settings, ...checks } },
      state: defaultState()
    })
  )
  await flush()
  await click(button(settings.container, 'Edit in Skill Manager'))
  expect(useMoly.getState().settingsView).toBe('config')
  const { container } = render(createElement(SkillsScreen))
  await flush()
  return container
}

it('opens the Skill flows page listing every flow when the checks name two flows', async () => {
  const screen = await editInSkillManager({ planChecks: 'Plan review', taskChecks: 'Build flow' })
  expect(screen.querySelector('main h2')?.textContent).toBe('Skill flows')
  const page = get(screen, 'main')
  expect(button(page, 'Build flow')).toBeDefined()
  expect(button(page, 'Plan review')).toBeDefined()
  await click(button(page, 'New skill flow'))
  expect(screen.querySelector('dialog')?.open).toBe(true)
})

it('opens the one flow the checks name', async () => {
  const screen = await editInSkillManager({ planChecks: null, taskChecks: 'Build flow' })
  expect(screen.querySelector('main h2')?.textContent).toBe('Build flow')
})

it('waits for the skill flows before the button can open one', async () => {
  const read = Promise.withResolvers<SkillsSnapshot>()
  mockMoly({ readSkills: () => read.promise })
  const { container } = render(
    createElement(AutopilotAndChecks, {
      orchestrator: newOrchestrator('p', []),
      state: defaultState()
    })
  )
  await flush()
  expect(button(container, 'Edit in Skill Manager').disabled).toBe(true)
  await act(async () => read.resolve(skills))
  expect(button(container, 'Edit in Skill Manager').disabled).toBe(false)
})

it('shows the Skill flows page when an open flow no longer exists', async () => {
  useMoly.setState({ skillsPage: 'flow:gone' })
  const { container } = render(createElement(SkillsScreen))
  await flush()
  expect(container.querySelector('main h2')?.textContent).toBe('Skill flows')
})

it('returns to the Skill flows page after deleting a flow', async () => {
  const deleteSkillFlow = vi.fn(async () => {})
  mockMoly({ readSkills: async () => skills, deleteSkillFlow })
  useMoly.setState({ skillsPage: 'flow:build' })
  const { container } = render(createElement(SkillsScreen))
  await flush()
  await click(button(container, 'Delete'))
  expect(deleteSkillFlow).toHaveBeenCalledWith('build')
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
