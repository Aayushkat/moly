import { expect, it } from 'vitest'
import { builtInSpaceRename, createSpace } from '../../src/main/spaces'
import { defaultState } from '../../src/main/store'

type NamedSpace = { id: string; slug: string; name: string }

const builtIn = (name: string): NamedSpace => ({ id: 'built-in', slug: 'default', name })
const other = (name: string): NamedSpace => ({ id: 'other', slug: 'other', name })

it('names a built-in space made in Russian in the language in use', () => {
  expect(builtInSpaceRename([builtIn('Основное')], 'en')).toEqual({
    id: 'built-in',
    name: 'Default'
  })
  expect(builtInSpaceRename([builtIn('Default')], 'ru')).toEqual({
    id: 'built-in',
    name: 'Основное'
  })
})

it("recognises each language's default name", () => {
  for (const name of ['Default', 'Основное', 'Основний', 'Predeterminado', 'Par défaut']) {
    expect(builtInSpaceRename([builtIn(name)], 'uk')?.name ?? name).toBe('Основний')
  }
})

it('keeps a name the author gave', () => {
  expect(builtInSpaceRename([builtIn('Work')], 'en')).toBeNull()
  expect(builtInSpaceRename([builtIn('default')], 'ru')).toBeNull()
})

it('changes nothing once the name is right', () => {
  expect(builtInSpaceRename([builtIn('Par défaut')], 'fr')).toBeNull()
})

it('leaves the name to another space that already holds it', () => {
  expect(builtInSpaceRename([builtIn('Основное'), other('default')], 'en')).toBeNull()
})

it('changes nothing without a built-in space', () => {
  expect(builtInSpaceRename([other('Основное')], 'en')).toBeNull()
})

it('never gives a new space the built-in slug', () => {
  const state = defaultState()
  state.spaces = []
  expect(createSpace(state, 'Default').slug).toBe('default-2')
})
