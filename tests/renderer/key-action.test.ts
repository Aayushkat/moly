import { expect, it } from 'vitest'
import { keyAction } from '../../src/renderer/src/key-action'
import { defaultShortcuts } from '../../src/shared/shortcuts'
import { defaultState } from '../../src/main/store'
import { createSpace } from '../../src/main/spaces'

const DEFAULT_SHORTCUTS = defaultShortcuts('mac')
const event = { key: '1', metaKey: true, ctrlKey: false, altKey: false, shiftKey: false }
it('resolves space actions by sidebar order and ignores missing spaces', () => {
  const state = defaultState()
  const second = createSpace(state, 'Second')
  second.sidebarOrder = -1
  expect(keyAction(DEFAULT_SHORTCUTS, state.spaces, event, 'mac')).toEqual({
    action: 'space',
    spaceId: second.id
  })
  expect(keyAction(DEFAULT_SHORTCUTS, [], event, 'mac')).toBeNull()
})
it('resolves remapped actions with exact modifiers and leaves unrelated keys alone', () => {
  expect(
    keyAction({ ...DEFAULT_SHORTCUTS, board: 'Meta+b' }, [], { ...event, key: 'b' }, 'mac')
  ).toEqual({
    action: 'board'
  })
  expect(keyAction(DEFAULT_SHORTCUTS, [], { ...event, key: 'k' }, 'mac')).toEqual({
    action: 'palette'
  })
  expect(keyAction(DEFAULT_SHORTCUTS, [], { ...event, key: 'k', shiftKey: true }, 'mac')).toBeNull()
  expect(keyAction(DEFAULT_SHORTCUTS, [], { ...event, key: 'Escape' }, 'mac')).toBeNull()
})

it('Option+B is the background strip shortcut, whatever character Option produces', () => {
  expect(
    keyAction(
      DEFAULT_SHORTCUTS,
      [],
      {
        key: '∫',
        code: 'KeyB',
        metaKey: false,
        ctrlKey: false,
        altKey: true,
        shiftKey: false
      },
      'mac'
    )
  ).toEqual({ action: 'background' })
})

it('on Windows Ctrl+digit picks a space and the Windows key does nothing', () => {
  const state = defaultState()
  const second = createSpace(state, 'Second')
  const windows = defaultShortcuts('windows')
  const two = { ...event, key: '2', metaKey: false, ctrlKey: true }
  expect(keyAction(windows, state.spaces, two, 'windows')).toEqual({
    action: 'space',
    spaceId: second.id
  })
  expect(keyAction(windows, state.spaces, { ...event, key: '2' }, 'windows')).toBeNull()
})
