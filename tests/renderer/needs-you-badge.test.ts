// @vitest-environment jsdom
import { createElement } from 'react'
import { expect, it } from 'vitest'
import { defaultState } from '../../src/main/store'
import { addProject } from '../../src/main/spaces'
import { BoardMenu } from '../../src/renderer/src/components/BoardMenu'
import { useMoly } from '../../src/renderer/src/store'
import { t } from '../../src/renderer/src/strings/t'
import { mockMoly, render } from '../fixtures/dom'
import { sessionOf, taskOf } from '../fixtures/session'

it('the board menu shows 99+ on Now and the space filter while the hint keeps the real count', () => {
  const state = defaultState()
  const project = addProject(state, '/own', state.spaces[0].id)
  state.tasks = Array.from({ length: 100 }, (_, i) =>
    taskOf(`task-${i}`, { projectId: project.id })
  )
  state.sessions = state.tasks.map((task) => sessionOf(task.id, { status: 'error' }))
  mockMoly({})
  useMoly.setState({ state })
  const { container } = render(createElement(BoardMenu, { state }))
  const badges = [...container.querySelectorAll<HTMLElement>('.badge')]
  expect(badges).toHaveLength(2)
  for (const badge of badges) {
    expect(badge.textContent).toBe('99+')
    expect(badge.title).toBe(t('board.needYou', { count: 100 }))
  }
})
