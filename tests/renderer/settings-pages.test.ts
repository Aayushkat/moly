import { expect, it } from 'vitest'
import { defaultState } from '../../src/main/store'
import { addProject, createSpace } from '../../src/main/spaces'
import type { AccountHealth, AppState } from '../../src/shared/types'
import {
  accountsToSignIn,
  currentSettingsRow,
  settingsProjects
} from '../../src/renderer/src/settings-pages'

function twoSpaces(): AppState {
  const state = defaultState()
  const home = state.spaces[0]
  home.sidebarOrder = 1
  const work = createSpace(state, 'Work')
  work.id = 'work'
  work.sidebarOrder = 0
  addProject(state, '/home-repo', home.id).id = 'home-project'
  addProject(state, '/work-repo', 'work').id = 'work-project'
  return state
}

it('opens a space row for a space id even when it is the only space', () => {
  const state = defaultState()
  const only = state.spaces[0].id
  expect(currentSettingsRow(state, 'general', only, null)).toBe(`space:${only}`)
  expect(currentSettingsRow(state, 'general', null, null)).toBe('general')
})

it('marks the project row over its space and falls back to General for a missing target', () => {
  const state = twoSpaces()
  expect(currentSettingsRow(state, 'general', 'work', 'work-project')).toBe('project:work-project')
  expect(currentSettingsRow(state, 'general', 'gone', null)).toBe('general')
})

it('marks the App page rows, the version for About and the changelog, and nothing for Agent config', () => {
  const state = twoSpaces()
  for (const page of ['accounts', 'agents', 'mcp', 'apps', 'notifications', 'shortcuts'] as const)
    expect(currentSettingsRow(state, page, null, null)).toBe(page)
  expect(currentSettingsRow(state, 'about', null, null)).toBe('about')
  expect(currentSettingsRow(state, 'changelog', null, null)).toBe('about')
  expect(currentSettingsRow(state, 'config', null, null)).toBeNull()
})

it.each(['linear', 'plugins'] as const)('keeps the space row marked on its %s page', (view) => {
  const state = twoSpaces()
  expect(currentSettingsRow(state, view, 'work', null)).toBe('space:work')
  expect(currentSettingsRow(state, view, null, null)).toBeNull()
})

it('lists projects in their spaces’ sidebar order', () => {
  expect(settingsProjects(twoSpaces()).map(({ id }) => id)).toEqual([
    'work-project',
    'home-project'
  ])
})

it('counts agent and GitHub accounts that need signing in again', () => {
  const state = defaultState()
  const account = {
    vendor: 'claude' as const,
    label: 'a',
    configDir: '/a',
    email: null,
    createdAt: ''
  }
  state.aiAccounts = [
    { ...account, id: 'out' },
    { ...account, id: 'missing' },
    { ...account, id: 'ok' }
  ]
  state.githubAccounts = [{ id: 'gh', login: 'me', ghConfigDir: '/gh', createdAt: '' }]
  const health = (state: AccountHealth['state']): AccountHealth => ({
    kind: 'claude',
    id: '',
    state,
    detail: null,
    checkedAt: ''
  })
  expect(
    accountsToSignIn(state, {
      out: health('signed-out'),
      missing: health('folder-missing'),
      ok: health('ok'),
      gh: health('signed-out'),
      linear: health('signed-out')
    })
  ).toBe(3)
})
