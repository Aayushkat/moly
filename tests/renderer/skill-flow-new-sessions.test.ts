// @vitest-environment jsdom
import { createElement } from 'react'
import { beforeEach, expect, it, vi } from 'vitest'
import { SkillFlowView } from '../../src/renderer/src/components/skills/SkillFlowView'
import { defaultState } from '../../src/main/store'
import { useMoly } from '../../src/renderer/src/store'
import { t } from '../../src/renderer/src/strings/t'
import type { AppState, SkillsSnapshot } from '../../src/shared/types'
import { button, click, flush, get, mockMoly, render } from '../fixtures/dom'
import { target } from '../fixtures/skills'

const flow = { id: 'flow', name: 'Build', skills: ['alpha', 'beta'] }
const data: SkillsSnapshot = {
  packs: [],
  packErrors: [],
  presets: [],
  skillFlows: [flow],
  skills: [],
  scopes: [
    {
      scope: { kind: 'base' },
      label: 'Base',
      targets: [target('base:claude', 'claude', '/base/claude/skills')]
    },
    {
      scope: { kind: 'space', spaceId: 'work' },
      label: 'Work',
      targets: [
        target('space:work:claude', 'claude', '/work/claude/skills'),
        target('space:work:codex', 'codex', '/work/codex/skills')
      ]
    },
    {
      scope: { kind: 'space', spaceId: 'pet' },
      label: 'Pet',
      targets: [target('space:pet:grok', 'grok', '/pet/grok/skills')]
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

function show(): HTMLElement {
  return render(
    createElement(SkillFlowView, { flow, data, refresh: async () => {}, deleted: () => {} })
  ).container
}

it('uses the flow for new sessions and places its skills into every space target', async () => {
  useMoly.setState({ state: stateWith(null) })
  const updateSettings = vi.fn(async () => {
    const state = stateWith('flow')
    useMoly.setState({ state })
    return state
  })
  const placeSkills = vi.fn(async () => ({ changed: 6, skipped: 0, kept: 0, failed: [] }))
  mockMoly({ updateSettings, placeSkills })
  const container = show()
  const toggle = button(container, t('skillFlows.useForNewSessions'))
  expect(toggle.getAttribute('aria-pressed')).toBe('false')
  await click(toggle)
  await flush()
  expect(updateSettings).toHaveBeenCalledExactlyOnceWith({ newSessionSkillFlowId: 'flow' })
  expect(placeSkills).toHaveBeenCalledExactlyOnceWith(
    ['alpha', 'beta'],
    ['space:work:claude', 'space:work:codex', 'space:pet:grok']
  )
  expect(get(container, 'p[role="status"]').textContent).toContain('6')
  expect(toggle.getAttribute('aria-pressed')).toBe('true')
})

it('stops using the flow for new sessions without touching placed skills', async () => {
  useMoly.setState({ state: stateWith('flow') })
  const updateSettings = vi.fn(async () => stateWith(null))
  const placeSkills = vi.fn()
  mockMoly({ updateSettings, placeSkills })
  await click(button(show(), t('skillFlows.useForNewSessions')))
  await flush()
  expect(updateSettings).toHaveBeenCalledExactlyOnceWith({ newSessionSkillFlowId: null })
  expect(placeSkills).not.toHaveBeenCalled()
})
