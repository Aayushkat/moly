// @vitest-environment jsdom
import { act, createElement } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { defaultState } from '../../src/main/store'
import { addProject } from '../../src/main/spaces'
import { ReviewPresetsView } from '../../src/renderer/src/components/skills/ReviewPresetsView'
import { useMoly } from '../../src/renderer/src/store'
import { t } from '../../src/renderer/src/strings/t'
import { newOrchestrator } from '../../src/shared/orchestrator/state'
import type { SkillFlow, SkillsSnapshot } from '../../src/shared/types'
import { button, click, get, mockMoly, render, stubResizeObserver } from '../fixtures/dom'

const build: SkillFlow = {
  id: 'build',
  name: 'Build flow',
  skills: ['alpha', 'gone'],
  kind: 'code'
}
const data: SkillsSnapshot = {
  presets: [],
  skillFlows: [build],
  packs: [],
  packErrors: [],
  scopes: [],
  skills: ['alpha', 'beta'].map((name) => ({
    name,
    description: `${name} skill`,
    tags: [],
    source: { kind: 'folder', path: `/library/${name}` },
    addedAt: '2026-12-01T00:00:00.000Z'
  }))
}

beforeEach(() => {
  stubResizeObserver()
  mockMoly({})
  const state = defaultState()
  state.settings.newSessionSkillFlowId = 'build'
  const project = addProject(state, '/repos/molylab', state.spaces[0].id)
  const orchestrator = newOrchestrator(project.id, [])
  useMoly.setState({
    state,
    orchestratorsLoaded: true,
    orchestrators: {
      [project.id]: {
        ...orchestrator,
        settings: { ...orchestrator.settings, taskChecks: 'Build flow' }
      }
    }
  })
})
afterEach(() => act(() => useMoly.setState(useMoly.getInitialState(), true)))

const show = (refresh = async (): Promise<void> => {}): HTMLElement =>
  render(createElement(ReviewPresetsView, { data, refresh })).container

const card = (container: HTMLElement): HTMLElement =>
  get(container, 'article[aria-label="Build flow"]')

it('shows a code and a plan group, the plan one saying no plan check runs yet', () => {
  const container = show()
  const code = get(container, 'section[id="code-review-presets"]')
  const plan = get(container, 'section[id="plan-review-presets"]')
  expect(code.textContent).toContain(t('skillFlows.groups.code.title'))
  expect(button(code, 'New code review preset')).toBeDefined()
  expect(plan.textContent).toContain(t('skillFlows.groups.plan.empty'))
  expect(button(plan, 'New plan review preset')).toBeDefined()
})

it('shows a card with its steps, the fixed last row and every place it is used', () => {
  const item = card(show())
  expect(get(item, 'input').value).toBe('Build flow')
  expect(item.textContent).toContain('Agent fixes the code')
  expect(item.textContent).toContain('Used in: New sessions · molylab orchestrator ②')
  expect(get(item, 's').textContent).toBe('gone')
  expect(button(item, 'Remove step: gone').textContent).toBe('Remove step')
})

it('creates a preset of the group’s kind with a free default name', async () => {
  const saveSkillFlow = vi.fn(async () => {})
  mockMoly({ saveSkillFlow })
  await click(button(show(), 'New plan review preset'))
  expect(saveSkillFlow).toHaveBeenCalledExactlyOnceWith({
    id: expect.any(String),
    name: 'New plan review preset',
    skills: [],
    kind: 'plan'
  })
})

it('moves and adds steps, offering only library skills not already in the card', async () => {
  const saveSkillFlow = vi.fn(async () => {})
  mockMoly({ saveSkillFlow })
  const item = card(show())
  await click(button(item, 'Move down: alpha'))
  expect(saveSkillFlow).toHaveBeenLastCalledWith({ ...build, skills: ['gone', 'alpha'] })
  await click(button(item, 'Add step'))
  const dialog = get(document, 'dialog')
  expect([...dialog.querySelectorAll('b')].map((name) => name.textContent)).toEqual(['beta'])
  await click(button(dialog, 'betabeta skill'))
  expect(saveSkillFlow).toHaveBeenLastCalledWith({ ...build, skills: ['alpha', 'gone', 'beta'] })
})

it('puts the old name back when main refuses a rename', async () => {
  mockMoly({
    saveSkillFlow: async () => {
      throw new Error('A review preset with this name already exists.')
    }
  })
  const item = card(show())
  const name = get(item, 'input')
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(name, 'Taken')
    name.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await act(async () => name.dispatchEvent(new FocusEvent('focusout', { bubbles: true })))
  expect(name.value).toBe('Build flow')
  expect(item.textContent).toContain('A review preset with this name already exists.')
})

it('asks before deleting and lists every place that falls back to None', async () => {
  const deleteSkillFlow = vi.fn(async () => {})
  const refresh = vi.fn(async () => {})
  mockMoly({ deleteSkillFlow })
  const item = card(show(refresh))
  await click(button(item, 'Delete Build flow'))
  const dialog = get(document, 'dialog')
  expect(dialog.textContent).toContain(
    'It is used in: New sessions · molylab orchestrator ②. Those places will use None.'
  )
  expect(deleteSkillFlow).not.toHaveBeenCalled()
  await click(button(dialog, 'Delete Build flow'))
  expect(deleteSkillFlow).toHaveBeenCalledExactlyOnceWith('build')
  expect(refresh).toHaveBeenCalled()
})
