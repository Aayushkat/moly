// @vitest-environment jsdom
import { createElement } from 'react'
import { beforeEach, expect, it, vi } from 'vitest'
import type { AppState, MergePolicy, Project } from '../../src/shared/types'
import { defaultState } from '../../src/main/store'
import { SettingsPanel } from '../../src/renderer/src/components/SettingsPanel'
import { Board } from '../../src/renderer/src/components/Board'
import { resultKey } from '../../src/renderer/src/needs-you'
import { useMoly } from '../../src/renderer/src/store'
import { t } from '../../src/renderer/src/strings/t'
import { sessionOf, taskOf } from '../fixtures/session'
import { button, change, click, flush, get, mockMoly, render } from '../fixtures/dom'

function boardState(policy: MergePolicy, overrides: Project['overrides'] = {}): AppState {
  const state = defaultState()
  state.settings.mergePolicy = policy
  state.projects = [
    {
      id: 'project',
      spaceId: state.spaces[0].id,
      name: 'Repo',
      slug: 'repo',
      secrets: [],
      repoPath: '/repo',
      overrides
    }
  ]
  state.tasks = [taskOf('active'), taskOf('quiet')]
  state.sessions = [sessionOf('active', { unread: true }), sessionOf('quiet')]
  return state
}

const initial = useMoly.getState()
const api = {
  checkAccounts: vi.fn(async () => []),
  listPlugins: vi.fn(async () => []),
  getAbout: vi.fn(async () => null),
  updateSettings: vi.fn(async () => {}),
  cleanupTask: vi.fn(async () => ({ removed: false, reason: 'Worktree has uncommitted changes' }))
}
beforeEach(() => {
  useMoly.setState(initial, true)
  vi.clearAllMocks()
  mockMoly(api)
})
it('edits switching settings while preserving auto-continue', async () => {
  const state = defaultState()
  useMoly.setState({ state, settingsView: 'accounts' })
  const view = render(createElement(SettingsPanel, { state }))
  await flush()
  const input = get(view.container, `input[aria-label="${t('switching.thresholdLabel')}"]`)
  expect(input.value).toBe('2')
  expect(view.container.textContent).toContain('% left')
  await change(input, '5')
  expect(api.updateSettings).toHaveBeenCalledWith({ switching: { thresholdPct: 5 } })
  await click(button(view.container, 'Switch accounts automatically (same vendor)'))
  expect(api.updateSettings).toHaveBeenCalledWith({ switching: { autoSwitchSameVendor: false } })
  api.updateSettings.mockClear()
  await change(input, '')
  expect(input.value).toBe('')
  expect(api.updateSettings).not.toHaveBeenCalled()
  await change(input, '101')
  expect(api.updateSettings).not.toHaveBeenCalled()
})
it('saves the default merge policy from Settings › Agents, which has no Inherit', async () => {
  const state = defaultState()
  useMoly.setState({ state, settingsView: 'agents' })
  const view = render(createElement(SettingsPanel, { state }))
  await flush()
  const select = get(view.container, `select[aria-label="${t('execution.merge')}"]`)
  expect(select.value).toBe('pr')
  expect(select.querySelector('option[value=""]')).toBeNull()
  await change(select, 'manual')
  expect(api.updateSettings).toHaveBeenCalledWith({ mergePolicy: 'manual' })
})
it.each(['pr', 'pr-auto'] as const)(
  'offers Remove… on idle worktrees for %s and shows a refusal',
  async (policy) => {
    const state = boardState(policy)
    // Hiding the finished result from Needs you moves its worktree to Idle.
    useMoly.setState({
      state,
      boardView: { page: 'idle', spaceId: null },
      hiddenResults: [resultKey(state.sessions[0])]
    })
    const view = render(createElement(Board, { state }))
    await flush()
    const removes = [...view.container.querySelectorAll('button')].filter(
      (b) => b.textContent === t('idle.remove')
    )
    expect(removes).toHaveLength(2)
    await click(removes[0])
    await click(button(view.container, t('idle.removeConfirm')))
    expect(api.cleanupTask).toHaveBeenCalledWith('active')
    expect(view.container.querySelector('[role="alert"]')?.textContent).toBe(
      'Worktree has uncommitted changes'
    )
  }
)
it('respects the project merge policy override', async () => {
  const state = boardState('pr', { mergePolicy: 'manual' })
  useMoly.setState({ state, boardView: { page: 'idle', spaceId: null } })
  const view = render(createElement(Board, { state }))
  await flush()
  expect(view.container.textContent).toContain('quiet')
  expect(view.container.textContent).not.toContain(t('idle.remove'))
})
