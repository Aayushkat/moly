// @vitest-environment jsdom
import { act, createElement } from 'react'
import { expect, it, vi } from 'vitest'
import { defaultState } from '../../src/main/store'
import { ProjectSettings } from '../../src/renderer/src/components/ProjectSettings'
import type { AppState, Project } from '../../src/shared/types'
import { button, change, click, flush, get, mockMoly, render } from '../fixtures/dom'
import { taskOf } from '../fixtures/session'

const project: Project = {
  id: 'p',
  spaceId: '',
  name: 'Site',
  slug: 'site',
  repoPath: '/code/site',
  secrets: [],
  overrides: {}
}

function stateWith(orchestrator: boolean): AppState {
  const state = defaultState()
  project.spaceId = state.spaces[0].id
  state.projects.push(project)
  if (orchestrator) state.tasks.push(taskOf('home', { projectId: 'p', orchestratorHome: true }))
  return state
}

function shown(state: AppState): ReturnType<typeof render> {
  return render(createElement(ProjectSettings, { state, project, space: state.spaces[0] }))
}

function choices(container: HTMLElement): string[] {
  return [...container.querySelectorAll('[role="radio"]')].map(
    (radio) => radio.getAttribute('aria-label') ?? ''
  )
}

it('offers the local choices under a hint naming the folder and saves the pick', async () => {
  const updateProjectOverrides = vi.fn(async () => defaultState())
  mockMoly({ projectHasRemote: async () => false, updateProjectOverrides })
  const { container } = shown(stateWith(true))
  await flush()
  expect(container.textContent).toContain(
    'Pick how a finished session’s work comes into your local folder /code/site.'
  )
  expect(choices(container)).toEqual([
    'Ask me',
    'Merge on its own',
    'Give to the orchestrator',
    'Manual'
  ])
  expect(button(container, 'Merge on its own').getAttribute('aria-checked')).toBe('true')
  expect(container.querySelector('select[aria-label="Merge policy"]')).toBeNull()
  await click(button(container, 'Ask me'))
  expect(updateProjectOverrides).toHaveBeenCalledWith('p', { localMerge: 'ask' })
})

it('leaves out Give to the orchestrator where the project has none', async () => {
  mockMoly({ projectHasRemote: async () => false })
  const { container } = shown(stateWith(false))
  await flush()
  expect(choices(container)).toEqual(['Ask me', 'Merge on its own', 'Manual'])
})

it('keeps the merge policy list for a project with a remote, its Inherit naming the default', async () => {
  const updateProjectOverrides = vi.fn(async () => defaultState())
  mockMoly({ projectHasRemote: async () => true, updateProjectOverrides })
  const state = stateWith(true)
  state.settings.mergePolicy = 'pr-auto'
  const { container } = shown(state)
  await flush()
  const select = get(container, 'select[aria-label="Merge policy"]')
  expect(select.querySelector('option[value=""]')?.textContent).toBe(
    'Inherit (Pull request with auto-merge)'
  )
  await change(select, 'manual')
  expect(updateProjectOverrides).toHaveBeenLastCalledWith('p', { mergePolicy: 'manual' })
  await change(select, '')
  expect(updateProjectOverrides).toHaveBeenLastCalledWith('p', { mergePolicy: null })
  expect(choices(container)).toEqual([])
  expect(container.textContent).not.toContain('local folder')
})

it('shows neither list while the remote check is loading', async () => {
  mockMoly({ projectHasRemote: () => new Promise<boolean>(() => {}) })
  const { container } = shown(stateWith(true))
  await flush()
  expect(container.querySelector('select[aria-label="Merge policy"]')).toBeNull()
  expect(choices(container)).toEqual([])
})

it('switches lists when the settings open again after a remote is added', async () => {
  let remote = false
  mockMoly({ projectHasRemote: async () => remote })
  const state = stateWith(false)
  const first = shown(state)
  await flush()
  expect(choices(first.container)).toHaveLength(3)
  first.unmount()
  remote = true
  const second = shown(state)
  await flush()
  expect(second.container.querySelector('select[aria-label="Merge policy"]')).not.toBeNull()
  expect(choices(second.container)).toEqual([])
})

it('says the remote check failed and shows the list once Retry reads it', async () => {
  const projectHasRemote = vi
    .fn<() => Promise<boolean>>()
    .mockRejectedValueOnce('unreadable')
    .mockResolvedValue(false)
  mockMoly({ projectHasRemote })
  const { container } = shown(stateWith(false))
  await flush()
  expect(container.querySelector('[role="alert"]')?.textContent).toContain(
    'Could not read the remotes of this project’s repository.'
  )
  expect(choices(container)).toEqual([])
  await click(button(container, 'Retry'))
  await flush()
  expect(container.querySelector('[role="alert"]')).toBeNull()
  expect(choices(container)).toEqual(['Ask me', 'Merge on its own', 'Manual'])
})

it('renames the project from its settings on Enter and leaves an empty name unsaved', async () => {
  const renameProject = vi.fn(async () => defaultState())
  mockMoly({ projectHasRemote: async () => true, renameProject })
  const { container } = shown(stateWith(false))
  await flush()
  const input = get(container, 'input[aria-label="Name"]')
  expect(input.value).toBe('Site')
  await act(async () => input.focus())
  await change(input, ' ')
  await act(async () => input.blur())
  expect(renameProject).not.toHaveBeenCalled()
  expect(input.value).toBe('Site')
  await act(async () => input.focus())
  await change(input, ' Сайт ')
  await act(async () => {
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
  })
  expect(renameProject).toHaveBeenCalledExactlyOnceWith('p', 'Сайт')
})
