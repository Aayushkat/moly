import { reorderSidebar } from '../../src/main/sidebar-order'
import type { AppState } from '../../src/shared/types'
import { expect, it } from 'vitest'
import { defaultState, parseState } from '../../src/main/store'
import { addProject, createSpace, moveProject } from '../../src/main/spaces'
import { dropPosition, sidebarItems } from '../../src/shared/sidebar-order'
import { boardModel } from '../../src/renderer/src/board-model'
import { sessionOf, taskOf } from '../fixtures/session'
import { t } from '../../src/renderer/src/strings/t'

function fixture(): AppState {
  const state = defaultState()
  createSpace(state, 'Other')
  addProject(state, '/one', state.spaces[0].id)
  addProject(state, '/two', state.spaces[0].id)
  state.tasks = ['a', 'b'].map((id) => taskOf(id, { projectId: state.projects[0].id }))
  state.sessions = ['x', 'y'].map((id) => sessionOf(id, { taskId: 'a' }))
  return state
}

it.each(['spaces', 'projects', 'tasks', 'sessions'] as const)(
  'persists %s sibling order, keeps canonical arrays and appends unranked items',
  (kind) => {
    const state = fixture()
    const [first, second] = state[kind]
    reorderSidebar(state, kind, second.id, first.id, 'before')
    const restored = parseState(JSON.stringify(state))
    if (!restored) throw new Error('State did not load')
    expect(sidebarItems(restored[kind]).map(({ id }) => id)).toEqual([second.id, first.id])
    expect(state[kind].map(({ id }) => id)).toEqual([first.id, second.id])
    expect(sidebarItems([...restored[kind], { id: 'new' }]).map(({ id }) => id)).toEqual([
      second.id,
      first.id,
      'new'
    ])
    reorderSidebar(state, kind, second.id, first.id, 'after')
    expect(sidebarItems(state[kind]).map(({ id }) => id)).toEqual([first.id, second.id])
  }
)

it('rejects cross-parent and missing reorder targets without mutation', () => {
  const state = fixture()
  state.tasks[1].projectId = state.projects[1].id
  state.sessions[1].taskId = 'b'
  state.projects[1].spaceId = state.spaces[1].id
  const before = structuredClone(state)
  for (const kind of ['projects', 'tasks', 'sessions'] as const) {
    expect(() =>
      reorderSidebar(state, kind, state[kind][0].id, state[kind][1].id, 'before')
    ).toThrow()
  }
  expect(() => reorderSidebar(state, 'spaces', 'missing', state.spaces[0].id, 'before')).toThrow()
  expect(state).toEqual(before)
})

it('moves an empty project to the end of the destination sidebar and refuses projects with tasks', () => {
  const state = fixture()
  const destination = state.spaces[1].id
  const existing = addProject(state, '/existing', destination)
  state.projects[1].sidebarOrder = 0
  moveProject(state, state.projects[1].id, destination)
  expect(
    sidebarItems(state.projects.filter((p) => p.spaceId === destination)).map((p) => p.id)
  ).toEqual([existing.id, state.projects[1].id])
  expect(() => moveProject(state, state.projects[0].id, destination)).toThrow(
    t('space.moveRefused')
  )
})

it('leaves Board urgency and equal-urgency order unchanged at all four levels', () => {
  const state = fixture()
  state.sessions.push(sessionOf('z', { taskId: 'b', status: 'error' }))
  const live = { requests: [], quickReplies: {}, lastLine: {}, background: {}, orchestrators: {} }
  const before = boardModel(state, live)
  for (const kind of ['spaces', 'projects', 'tasks', 'sessions'] as const) {
    reorderSidebar(state, kind, state[kind][1].id, state[kind][0].id, 'before')
  }
  const after = boardModel(state, live)
  expect(after.lanes).toEqual(before.lanes)
  expect(after.needsYou).toEqual(before.needsYou)
})

it.each([-1, 0.5, 'first', null])('rejects invalid persisted sidebar rank %j', (rank) => {
  const state = fixture()
  const raw = { ...state, spaces: [{ ...state.spaces[0], sidebarOrder: rank }] }
  expect(parseState(JSON.stringify(raw))).toBeNull()
})

it('reorders only live sessions and rejects all past session drops', () => {
  const state = fixture()
  state.sessions.push(
    sessionOf('archived', { taskId: 'a', archivedAt: '2026-01-01' }),
    sessionOf('archived-old', { taskId: 'a', supersededBy: 'archived' }),
    sessionOf('x-old', { taskId: 'a', supersededBy: 'x' }),
    sessionOf('x-older', { taskId: 'a', supersededBy: 'x-old' }),
    sessionOf('y-old', { taskId: 'a', supersededBy: 'y' })
  )
  const before = structuredClone(state)
  for (const [source, target] of [
    ['x', 'archived'],
    ['x', 'x-old'],
    ['x-old', 'y-old'],
    ['x-old', 'archived-old'],
    ['archived-old', 'archived'],
    ['x-older', 'x-old']
  ]) {
    for (const [id, targetId] of [
      [source, target],
      [target, source]
    ]) {
      expect(() => reorderSidebar(state, 'sessions', id, targetId, 'after')).toThrow()
    }
  }
  expect(state).toEqual(before)
  for (const [source, target] of [['y', 'x']]) {
    reorderSidebar(state, 'sessions', source, target, 'before')
    expect(
      sidebarItems(state.sessions.filter((session) => [source, target].includes(session.id))).map(
        ({ id }) => id
      )
    ).toEqual([source, target])
  }
  expect(state.sessions.find(({ id }) => id === 'y-old')?.sidebarOrder).toBeUndefined()
})

it.each(['horizontal', 'vertical'] as const)('decides %s drops at the midpoint', (axis) => {
  const rect = { left: 40, top: 10, width: 30, height: 20 }
  const point = (coordinate: number): { x: number; y: number } =>
    axis === 'horizontal' ? { x: coordinate, y: 999 } : { x: 999, y: coordinate }
  const midpoint = axis === 'horizontal' ? 55 : 20
  expect(dropPosition(rect, point(midpoint - 1), axis)).toBe('before')
  expect(dropPosition(rect, point(midpoint), axis)).toBe('before')
  expect(dropPosition(rect, point(midpoint + 1), axis)).toBe('after')
})
