import { expect, it } from 'vitest'
import { defaultState, normalizeState, parseState } from '../../src/main/store'
import { createSpace } from '../../src/main/spaces'
import { parsePayload } from '../../src/main/ipc-payload'
import { DEFAULT_SPACE_ICON, SPACE_ICONS, firstSpaceColor } from '../../src/shared/space-look'

it('migrates all six old hues exactly once and supplies the default icon', () => {
  const oldColors = [0, 7, 8, 6, 3, 9]
  oldColors.forEach((color, index) => {
    const state = defaultState()
    state.spaces[0].color = index
    Reflect.deleteProperty(state.spaces[0], 'icon')
    const loaded = parseState(JSON.stringify(state))
    expect(loaded?.spaces[0]).toMatchObject({
      color,
      icon: DEFAULT_SPACE_ICON
    })
    expect(normalizeState(loaded)).toEqual(loaded)
    expect(state.spaces[0]).not.toHaveProperty('icon')
  })
})

it('chooses the first unused color, reuses holes and falls back when full', () => {
  const state = defaultState()
  for (let color = 1; color < 10; color++)
    expect(createSpace(state, String(color))).toMatchObject({ color, icon: DEFAULT_SPACE_ICON })
  expect(firstSpaceColor(state.spaces)).toBe(0)
  state.spaces.splice(4, 1)
  expect(createSpace(state, 'Vacancy').color).toBe(4)
  expect(createSpace(state, 'Chosen', { icon: 'paw', color: 9 })).toMatchObject({
    icon: 'paw',
    color: 9
  })
})

it('validates appearance on disk and on create and update IPC boundaries', () => {
  for (const icon of SPACE_ICONS) {
    expect(parsePayload('createSpace', ['Work', { icon, color: 9 }])).toEqual([
      'Work',
      { icon, color: 9 }
    ])
    expect(parsePayload('updateSpace', ['s', { name: 'Work', icon, color: 9 }])).toEqual([
      's',
      { name: 'Work', icon, color: 9 }
    ])
  }
  for (const look of [
    { icon: 'missing', color: 0 },
    { icon: 'paw', color: -1 },
    { icon: 'paw', color: 10 },
    { icon: 'paw', color: 1.5 },
    { icon: null, color: 0 }
  ]) {
    expect(() => parsePayload('createSpace', ['Work', look])).toThrow()
    expect(() => parsePayload('updateSpace', ['s', look])).toThrow()
    const state = defaultState()
    Object.assign(state.spaces[0], look)
    expect(parseState(JSON.stringify(state))).toBeNull()
  }
})
