// @vitest-environment jsdom
import { createElement } from 'react'
import { beforeEach, expect, it, vi } from 'vitest'
import { PresetPlaces } from '../../src/renderer/src/components/skills/PresetPlaces'
import { defaultState } from '../../src/main/store'
import { addProject } from '../../src/main/spaces'
import { newOrchestrator } from '../../src/shared/orchestrator/state'
import { useMoly } from '../../src/renderer/src/store'
import { t } from '../../src/renderer/src/strings/t'
import type { AppState, SkillFlow, SkillsSnapshot } from '../../src/shared/types'
import { button, click, flush, mockMoly, render } from '../fixtures/dom'
import { target } from '../fixtures/skills'

const flows: SkillFlow[] = [
  { id: 'build', name: 'Build', skills: ['alpha', 'beta'], kind: 'code' },
  { id: 'plan', name: 'Plan review', skills: ['alpha'], kind: 'plan' }
]
const data: SkillsSnapshot = {
  packs: [],
  packErrors: [],
  presets: [],
  skillFlows: flows,
  skills: ['alpha', 'beta'].map((name) => ({
    name,
    description: name,
    tags: [],
    source: { kind: 'folder', path: '/source' },
    addedAt: '2026-12-01T00:00:00.000Z'
  })),
  scopes: [
    {
      scope: { kind: 'base' },
      label: 'All spaces',
      targets: [target('base:claude', 'claude', '/base/claude', { alpha: 'current' })]
    },
    {
      scope: { kind: 'space', spaceId: 'work' },
      label: 'Work',
      targets: [
        target('work:claude', 'claude', '/work/claude', { alpha: 'current', beta: 'current' })
      ]
    },
    {
      scope: { kind: 'space', spaceId: 'pet' },
      label: 'Pet',
      targets: [target('pet:grok', 'grok', '/pet/grok')]
    }
  ]
}

function stateWith(id: string | null): AppState {
  const state = defaultState()
  state.settings.newSessionSkillFlowId = id
  return state
}

const initial = useMoly.getState()
beforeEach(() => useMoly.setState(initial, true))

const show = (refresh = async (): Promise<void> => {}): HTMLElement =>
  render(createElement(PresetPlaces, { data, refresh })).container

const menuItems = (container: HTMLElement): (string | null)[] =>
  [...container.querySelectorAll('[role="menuitemradio"]')].map((item) =>
    item.getAttribute('aria-label')
  )

const readiness = (container: HTMLElement): (string | null)[] =>
  [...container.querySelectorAll('[data-readiness]')].map((glyph) =>
    glyph.getAttribute('data-readiness')
  )

it('offers code presets for new sessions and turns the chosen one on in every space', async () => {
  useMoly.setState({ state: stateWith(null) })
  const updateSettings = vi.fn(async () => {
    useMoly.setState({ state: stateWith('build') })
    return stateWith('build')
  })
  const placeSkills = vi.fn(async () => ({ changed: 3, skipped: 0, kept: 0, failed: [] }))
  const refresh = vi.fn(async () => {})
  mockMoly({ updateSettings, placeSkills })
  const container = show(refresh)
  expect(readiness(container)).toEqual(['none', 'none'])
  await click(button(container, t('skillFlows.places.allNew')))
  expect(menuItems(container)).toEqual([t('skillFlows.none'), 'Build'])
  await click(button(container, 'Build'))
  await flush()
  expect(updateSettings).toHaveBeenCalledExactlyOnceWith({ newSessionSkillFlowId: 'build' })
  expect(placeSkills).toHaveBeenCalledExactlyOnceWith(
    ['alpha', 'beta'],
    ['work:claude', 'pet:grok', 'base:claude']
  )
  expect(refresh).toHaveBeenCalledOnce()
})

it('asks before turning a skill on for a space that follows All spaces', async () => {
  useMoly.setState({ state: stateWith('build') })
  const placeSkills = vi.fn(async () => ({ changed: 1, skipped: 0, kept: 0, failed: [] }))
  mockMoly({ placeSkills })
  const container = show()
  expect(readiness(container)).toEqual(['ready', 'off'])
  expect(container.textContent).toContain(t('skillFlows.places.followsAll'))
  await click(button(container, t('skillFlows.places.turnOnIn', { place: 'Pet' })))
  expect(placeSkills).not.toHaveBeenCalled()
  const dialog = document.querySelector('dialog')
  expect(dialog?.textContent).toContain(
    t('skillFlows.places.confirmBody', { space: 'Pet', skills: 'beta' })
  )
  await click(button(dialog as HTMLElement, t('skillFlows.places.turnOn')))
  await flush()
  expect(placeSkills).toHaveBeenCalledExactlyOnceWith(['beta'], ['base:claude'])
})

it('shows a stored plan preset for new sessions as None with a warning', () => {
  useMoly.setState({ state: stateWith('plan') })
  mockMoly({})
  const container = show()
  expect(button(container, t('skillFlows.places.allNew')).textContent).toBe(t('skillFlows.none'))
  expect(container.textContent).toContain(
    t('orchestrator.checks.wrongKind.code', { name: 'Plan review' })
  )
})

it('shows each orchestrator with a Plan check of plan presets and a Task check of code presets', async () => {
  const state = stateWith(null)
  const project = addProject(state, '/repos/moly', state.spaces[0].id)
  useMoly.setState({ state, orchestratorsLoaded: false })
  const changeOrchestratorSettings = vi.fn(async () => {})
  mockMoly({ changeOrchestratorSettings })
  const container = show()
  expect(container.textContent).toContain(t('skillFlows.places.loading'))
  useMoly.setState({
    orchestratorsLoaded: true,
    orchestrators: { [project.id]: newOrchestrator(project.id, []) }
  })
  await flush()
  const plan = `${t('skillFlows.places.orchestratorPlan')} · ${project.name}`
  await click(button(container, plan))
  expect(menuItems(container)).toEqual([t('orchestrator.checks.noFlow'), 'Plan review'])
  await click(button(container, 'Plan review'))
  await flush()
  expect(changeOrchestratorSettings).toHaveBeenCalledExactlyOnceWith(project.id, {
    planChecks: 'Plan review'
  })
  await click(button(container, `${t('skillFlows.places.orchestratorTask')} · ${project.name}`))
  expect(menuItems(container)).toEqual([t('orchestrator.checks.noFlow'), 'Build'])
})

it('keeps the All spaces confirmation open with the error when turning on fails', async () => {
  useMoly.setState({ state: stateWith('build') })
  const refresh = vi.fn(async () => {})
  mockMoly({ placeSkills: vi.fn(async () => Promise.reject(new Error('disk full'))) })
  const container = show(refresh)
  await click(button(container, t('skillFlows.places.turnOnIn', { place: 'Pet' })))
  const dialog = document.querySelector('dialog') as HTMLElement
  await click(button(dialog, t('skillFlows.places.turnOn')))
  await flush()
  expect(document.querySelector('dialog')?.textContent).toContain(
    t('skillFlows.places.turnOnFailed', { detail: 'disk full' })
  )
  expect(refresh).toHaveBeenCalledOnce()
})
