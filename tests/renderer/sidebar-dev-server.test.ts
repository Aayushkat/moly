// @vitest-environment jsdom
import { act, createElement } from 'react'
import { beforeEach, expect, it, vi } from 'vitest'
import { defaultState } from '../../src/main/store'
import { addProject } from '../../src/main/spaces'
import { Sidebar } from '../../src/renderer/src/components/Sidebar'
import { apply, useMoly } from '../../src/renderer/src/store'
import { render, mockMoly, stubResizeObserver, stubScrollIntoView } from '../fixtures/dom'
import { taskOf } from '../fixtures/session'
import { t } from '../../src/renderer/src/strings/t'

const initial = useMoly.getState()
beforeEach(() => {
  useMoly.setState(initial, true)
  stubResizeObserver()
  stubScrollIntoView()
})

function setup(): { row: (id: string) => HTMLElement } {
  const state = defaultState()
  const project = addProject(state, '/one', state.spaces[0].id)
  state.tasks = ['a', 'b'].map((id) => taskOf(id, { projectId: project.id }))
  mockMoly({ updateSettings: vi.fn(async () => {}) })
  useMoly.setState({ state, emptySpaceId: state.spaces[0].id })
  const { container } = render(createElement(Sidebar, { state }))
  return {
    row: (id) => {
      const row = container.querySelector<HTMLElement>(`[data-sidebar-id="${id}"]`)
      if (!row) throw new Error(`Missing row ${id}`)
      return row
    }
  }
}

it('shows answering ports only on their worktree and removes them when the event clears', async () => {
  const { row } = setup()
  const label = t('sidebar.devServer', { port: 5173 })
  expect(row('a').textContent).not.toContain(':5173')
  await act(async () => apply({ type: 'dev-servers', ports: { a: [3000, 5173] } }))
  const badge = row('a').querySelector(`[aria-label="${label}"]`)
  expect(badge?.textContent).toBe(':5173')
  expect(row('a').textContent).toContain(':3000')
  expect(row('b').textContent).not.toContain(':5173')
  expect(badge?.parentElement?.classList.contains('group-hover:hidden')).toBe(true)
  expect(badge?.parentElement?.classList.contains('group-focus-within:hidden')).toBe(true)
  await act(async () => apply({ type: 'dev-servers', ports: { a: [] } }))
  expect(row('a').querySelector(`[aria-label="${label}"]`)).toBeNull()
  expect(row('a').textContent).not.toContain(':3000')
  expect(row('a').querySelector('.side-row')?.textContent).toBe('a')
  await act(async () => apply({ type: 'dev-servers', ports: { a: [5173] } }))
  expect(row('a').querySelector(`[aria-label="${label}"]`)?.textContent).toBe(':5173')
})
