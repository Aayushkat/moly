import { expect, it } from 'vitest'
import { defaultState, parseState } from '../../src/main/store'
import { parsePayload } from '../../src/main/ipc-payload'
import { appMenuTemplate } from '../../src/main/app-menu'
import { defaultShortcuts, shortcutFromKey, validShortcuts } from '../../src/shared/shortcuts'

const DEFAULT_SHORTCUTS = defaultShortcuts('mac')

it('migrates old state, round-trips custom shortcuts, and rejects duplicates at the IPC boundary', () => {
  const state = defaultState()
  Reflect.deleteProperty(state.settings, 'shortcuts')
  expect(parseState(JSON.stringify(state))?.settings.shortcuts).toEqual(DEFAULT_SHORTCUTS)
  state.settings.shortcuts = { ...DEFAULT_SHORTCUTS, board: 'Control+b' }
  expect(parseState(JSON.stringify(state))?.settings.shortcuts.board).toBe('Control+b')
  expect(parsePayload('updateSettings', [{ shortcuts: state.settings.shortcuts }])).toEqual([
    { shortcuts: state.settings.shortcuts }
  ])
  expect(() =>
    parsePayload('updateSettings', [{ shortcuts: { ...DEFAULT_SHORTCUTS, board: 'Meta+1' } }])
  ).toThrow()
  expect(validShortcuts({ ...DEFAULT_SHORTCUTS, board: 'b' }, 'mac')).toBe(false)
  expect(validShortcuts({ ...DEFAULT_SHORTCUTS, board: 'Meta+B' }, 'mac')).toBe(false)
})

it('normalizes keys and matches exact modifiers', () => {
  expect(
    shortcutFromKey(
      { key: 'K', metaKey: true, ctrlKey: false, altKey: false, shiftKey: true },
      'mac'
    )
  ).toBe('Meta+Shift+k')
  expect(
    shortcutFromKey(
      { key: 'k', metaKey: false, ctrlKey: false, altKey: false, shiftKey: false },
      'mac'
    )
  ).toBeNull()
})

it('keeps native settings and close outside customizable shortcuts', () => {
  expect(Object.keys(DEFAULT_SHORTCUTS)).not.toContain('settings')
  expect(Object.keys(DEFAULT_SHORTCUTS)).not.toContain('close')
  expect(validShortcuts({ ...DEFAULT_SHORTCUTS, board: 'Meta+,' }, 'mac')).toBe(false)
  expect(validShortcuts({ ...DEFAULT_SHORTCUTS, board: 'Meta+w' }, 'mac')).toBe(false)
  const menu = appMenuTemplate(
    {
      softRestart: () => {},
      goBack: () => {},
      safeReload: () => {},
      resetChatTextSize: () => {},
      openSettings: () => {},
      openChangelog: () => {},
      exportDiagnostics: () => {},
      close: () => {}
    },
    'mac'
  )
  const settings = menu[0].submenu
  const file = menu[1].submenu
  expect(
    Array.isArray(settings) && settings.find((item) => item.id === 'settings')?.accelerator
  ).toBe('CmdOrCtrl+,')
  expect(Array.isArray(file) && file.find((item) => item.id === 'close')?.accelerator).toBe(
    'CmdOrCtrl+W'
  )
})

it('loads the rest of state despite unknown, conflicting and malformed saved shortcuts', () => {
  const state = defaultState()
  state.spaces[0].name = 'Keep my work'
  const saved = {
    ...state,
    settings: {
      ...state.settings,
      shortcuts: {
        ...DEFAULT_SHORTCUTS,
        futureAction: 'Meta+j',
        space1: 'Meta+2',
        board: 'Control+b',
        palette: 42
      }
    }
  }
  const loaded = parseState(JSON.stringify(saved))
  expect(loaded?.spaces).toEqual(state.spaces)
  expect(loaded?.settings.shortcuts).toEqual({ ...DEFAULT_SHORTCUTS, board: 'Control+b' })
  expect(() => parsePayload('updateSettings', [{ shortcuts: saved.settings.shortcuts }])).toThrow()
})

it('keeps ⌘0 available for Board and refuses combinations reserved by the native menu', () => {
  const menu = appMenuTemplate(
    {
      softRestart: () => {},
      goBack: () => {},
      safeReload: () => {},
      resetChatTextSize: () => {},
      openSettings: () => {},
      openChangelog: () => {},
      exportDiagnostics: () => {},
      close: () => {}
    },
    'mac'
  )
  const view = menu.find(({ role }) => role === 'viewMenu')?.submenu
  expect(Array.isArray(view) && view.find(({ role }) => role === 'resetZoom')).toMatchObject({
    accelerator: '',
    registerAccelerator: false
  })
  expect(validShortcuts(DEFAULT_SHORTCUTS, 'mac')).toBe(true)
  expect(validShortcuts({ ...DEFAULT_SHORTCUTS, board: 'Meta+q' }, 'mac')).toBe(false)
  expect(validShortcuts({ ...DEFAULT_SHORTCUTS, board: 'Meta+\n' }, 'mac')).toBe(false)
  expect(validShortcuts({ ...DEFAULT_SHORTCUTS, board: 'Control+arrowleft' }, 'mac')).toBe(true)
})

it('preserves valid exchanged bindings while discarding an unrelated invalid saved entry', () => {
  const state = defaultState()
  const shortcuts = { ...DEFAULT_SHORTCUTS, space1: 'Meta+2', space2: 'Meta+1', palette: 'broken' }
  const saved = { ...state, settings: { ...state.settings, shortcuts } }
  expect(parseState(JSON.stringify(saved))?.settings.shortcuts).toEqual({
    ...DEFAULT_SHORTCUTS,
    space1: 'Meta+2',
    space2: 'Meta+1'
  })
})

it('keeps whole-window zoom in View without keys and dispatches chat reset', () => {
  let resets = 0
  const menu = appMenuTemplate(
    {
      softRestart: () => {},
      goBack: () => {},
      safeReload: () => {},
      resetChatTextSize: () => {
        resets++
      },
      openSettings: () => {},
      openChangelog: () => {},
      exportDiagnostics: () => {},
      close: () => {}
    },
    'mac'
  )
  const view = menu.find(({ role }) => role === 'viewMenu')?.submenu
  if (!Array.isArray(view)) throw new Error('Missing View menu')
  for (const role of ['zoomIn', 'zoomOut', 'resetZoom']) {
    expect(view.find((item) => item.role === role)).toMatchObject({
      accelerator: '',
      registerAccelerator: false
    })
  }
  const reset = view.find((item) => item.id === 'reset-chat-text-size')
  expect(reset?.label).toBe('Reset chat text size')
  if (!reset?.click) throw new Error('Missing reset action')
  Reflect.apply(reset.click, undefined, [])
  expect(resets).toBe(1)
})

it('accepts only chat text sizes in 10% steps between 80% and 200%', () => {
  for (let chatTextSize = 80; chatTextSize <= 200; chatTextSize += 10) {
    expect(parsePayload('updateSettings', [{ chatTextSize }])).toEqual([{ chatTextSize }])
  }
  for (const chatTextSize of [70, 210, 105, 100.1, '120', null]) {
    expect(() => parsePayload('updateSettings', [{ chatTextSize }])).toThrow(
      'Chat text size must be 80% to 200% in steps of 10%.'
    )
    const state = defaultState()
    expect(
      parseState(JSON.stringify({ ...state, settings: { ...state.settings, chatTextSize } }))
    ).toBeNull()
  }
})

it('reserves the session switcher binding with Shift and keeps old saves without it', () => {
  expect(DEFAULT_SHORTCUTS.sessionSwitch).toBe('Control+tab')
  expect(validShortcuts({ ...DEFAULT_SHORTCUTS, board: 'Control+Shift+tab' }, 'mac')).toBe(false)
  expect(validShortcuts({ ...DEFAULT_SHORTCUTS, sessionSwitch: 'Control+Shift+tab' }, 'mac')).toBe(
    false
  )
  expect(validShortcuts({ ...DEFAULT_SHORTCUTS, sessionSwitch: 'Meta+Shift+z' }, 'mac')).toBe(false)
  expect(validShortcuts({ ...DEFAULT_SHORTCUTS, sessionSwitch: 'Meta+z' }, 'mac')).toBe(false)
  expect(validShortcuts({ ...DEFAULT_SHORTCUTS, sessionSwitch: 'Alt+tab' }, 'mac')).toBe(true)
  const state = defaultState()
  const old: Record<string, string> = { ...DEFAULT_SHORTCUTS, board: 'Control+Shift+tab' }
  Reflect.deleteProperty(old, 'sessionSwitch')
  const saved = { ...state, settings: { ...state.settings, shortcuts: old } }
  expect(parseState(JSON.stringify(saved))?.settings.shortcuts).toEqual(DEFAULT_SHORTCUTS)
  Reflect.deleteProperty(old, 'board')
  saved.settings.shortcuts = { ...old, palette: 'Meta+p' }
  expect(parseState(JSON.stringify(saved))?.settings.shortcuts).toEqual({
    ...DEFAULT_SHORTCUTS,
    palette: 'Meta+p'
  })
})
