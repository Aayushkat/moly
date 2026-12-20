import { expect, it } from 'vitest'
import { defaultState } from '../../src/main/store'
import {
  addProject,
  createSpace,
  moveProject,
  renameProject,
  renameSpace,
  slugifySpace
} from '../../src/main/spaces'
import { taskOf } from '../fixtures/session'

it('slugifies, bounds and disambiguates space slugs', () => {
  expect(slugifySpace('Acme Work', [])).toBe('acme-work')
  expect(slugifySpace('Работа', [])).toMatch(/^space-[0-9a-f]{6}$/)
  expect(slugifySpace('Pet', ['pet'])).toBe('pet-2')
  const long = 'a'.repeat(40)
  expect(slugifySpace(long, ['a'.repeat(30)])).toHaveLength(30)
})

it('createSpace un-hides the default space, assigns the next colour and rename keeps the slug', () => {
  const state = defaultState()
  const pet = createSpace(state, ' Pet ')
  expect(state.spaces.every((space) => !space.hidden)).toBe(true)
  expect(pet).toMatchObject({
    name: 'Pet',
    slug: 'pet',
    color: 1,
    permissionPolicy: 'full'
  })
  renameSpace(state, pet.id, 'Personal')
  expect(pet).toMatchObject({ name: 'Personal', slug: 'pet' })
  expect(() => createSpace(state, ' personal ')).toThrow('A space with this name already exists')
  expect(() => renameSpace(state, pet.id, ' ')).toThrow()
  expect(() => createSpace(state, 'x'.repeat(41))).toThrow()
})

it('moveProject moves only projects without tasks', () => {
  const state = defaultState()
  const pet = createSpace(state, 'Pet')
  state.projects.push({
    id: 'project',
    name: 'Repo',
    slug: 'repo',
    repoPath: '/repo',
    spaceId: state.spaces[0].id,
    secrets: [],
    overrides: {}
  })
  moveProject(state, 'project', pet.id)
  expect(state.projects[0].spaceId).toBe(pet.id)
  state.tasks.push(taskOf('task'))
  expect(() => moveProject(state, 'project', state.spaces[0].id)).toThrow(
    'Only a project without worktrees can move to another space'
  )
  expect(state.projects[0].spaceId).toBe(pet.id)
})

it('colours fill unused slots then reuse the first, and identities are independent', () => {
  const state = defaultState()
  for (let index = 1; index <= 10; index++) {
    expect(createSpace(state, `Space ${index}`).color).toBe(index % 10)
  }
  state.spaces[1].identity.claudeAccountIds.push('account')
  expect(state.spaces[0].identity.claudeAccountIds).toEqual([])
  expect(state.spaces[2].identity.claudeAccountIds).toEqual([])
  state.spaces = state.spaces.filter((space) => space.color !== 3)
  expect(createSpace(state, 'Vacancy').color).toBe(3)
})

it('refuses invalid renames and destinations without changing state; moves avoid slug collisions', () => {
  const state = defaultState()
  const pet = createSpace(state, 'Pet')
  const before = structuredClone(state)
  expect(() => renameSpace(state, pet.id, 'DEFAULT')).toThrow(
    'A space with this name already exists'
  )
  expect(() => renameSpace(state, 'gone', 'Work')).toThrow()
  expect(state).toEqual(before)
  state.projects.push(
    {
      id: 'p',
      name: 'Repo',
      slug: 'repo',
      repoPath: '/repo',
      spaceId: state.spaces[0].id,
      secrets: [],
      overrides: {}
    },
    {
      id: 'other',
      name: 'Repo',
      slug: 'repo',
      repoPath: '/other',
      spaceId: pet.id,
      secrets: [],
      overrides: {}
    }
  )
  expect(() => moveProject(state, 'p', 'gone')).toThrow()
  expect(state.projects[0].spaceId).toBe(state.spaces[0].id)
  moveProject(state, 'p', pet.id)
  expect(state.projects[0]).toMatchObject({ spaceId: pet.id, slug: 'repo-2', repoPath: '/repo' })
})

it.each(['\u200b\u200d', '\u2060\ufeff', '\u2800', '\u202eWork', 'Work\u2066', '\u061cWork'])(
  'rejects invisible names and bidi controls: %j',
  (name) => {
    const state = defaultState()
    expect(() => createSpace(state, name)).toThrow(
      'Space names need a visible character and no text-direction controls'
    )
    expect(() => renameSpace(state, state.spaces[0].id, name)).toThrow(
      'Space names need a visible character and no text-direction controls'
    )
  }
)

it('stores NFC names on create and rename and compares legacy NFD names canonically', () => {
  const state = defaultState()
  const space = createSpace(state, 'Cafe\u0301')
  expect(space.name).toBe('Café')
  renameSpace(state, space.id, 'The\u0301')
  expect(space.name).toBe('Thé')
  space.name = 'Cafe\u0301'
  expect(() => createSpace(state, 'CAFÉ')).toThrow('A space with this name already exists')
  expect(() => renameSpace(state, state.spaces[0].id, 'Café')).toThrow(
    'A space with this name already exists'
  )
})

it('assigns distinct project slugs for equal folder names in one space', () => {
  const state = defaultState()
  const spaceId = state.spaces[0].id
  expect(addProject(state, '/one/repo', spaceId).slug).toBe('repo')
  expect(addProject(state, '/two/repo', spaceId).slug).toBe('repo-2')
})
it('returns an existing project for the same repository path', () => {
  const state = defaultState()
  const spaceId = state.spaces[0].id
  const project = addProject(state, '/repo', spaceId)
  expect(addProject(state, '/repo', spaceId)).toBe(project)
  expect(state.projects).toHaveLength(1)
})
it('refuses adding a repository already in another space', () => {
  const state = defaultState()
  addProject(state, '/repo', state.spaces[0].id)
  const other = createSpace(state, 'Work')
  expect(() => addProject(state, '/repo', other.id)).toThrow('Default')
  expect(state.projects).toHaveLength(1)
})

it('renames only the shown project name, in any script, and keeps its folder, slug and id', () => {
  const state = defaultState()
  const project = addProject(state, '/work/repo', state.spaces[0].id)
  renameProject(state, project.id, '  Мои\u0306 проект Ёлка ')
  expect(state.projects[0]).toEqual({ ...project, name: 'Мой проект Ёлка' })
  expect(() => renameProject(state, project.id, ' ')).toThrow(
    'Project names must contain 1–80 characters'
  )
  expect(() => renameProject(state, project.id, 'я'.repeat(81))).toThrow(
    'Project names must contain 1–80 characters'
  )
  expect(() => renameProject(state, project.id, '\u202eWork')).toThrow(
    'Project names need a visible character and no text-direction controls'
  )
  expect(() => renameProject(state, 'gone', 'Work')).toThrow()
  expect(state.projects[0].name).toBe('Мой проект Ёлка')
})
