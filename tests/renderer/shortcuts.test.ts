// @vitest-environment jsdom
import { CHAT_TEXT_ACTIONS } from '../../src/shared/chat-text-size'
import { act, createElement } from 'react'
import { beforeEach, expect, it, vi } from 'vitest'
import { defaultState, parseState } from '../../src/main/store'
import { addProject, createSpace } from '../../src/main/spaces'
import {
  SPACE_SHORTCUTS,
  defaultShortcuts,
  shortcutLabel,
  validShortcuts
} from '../../src/shared/shortcuts'
import { shortcutTooltip } from '../../src/renderer/src/shortcut-tooltip'
import { SWITCHER_DELAY_MS } from '../../src/renderer/src/session-switcher'
import App from '../../src/renderer/src/App'
import { ShortcutsSettings } from '../../src/renderer/src/components/ShortcutsSettings'
import { apply, select, selectSpace, useMoly } from '../../src/renderer/src/store'
import { t } from '../../src/renderer/src/strings/t'
import {
  button,
  click,
  mockMoly,
  render,
  stubResizeObserver,
  stubScrollIntoView
} from '../fixtures/dom'
import { sessionOf, taskOf } from '../fixtures/session'

const DEFAULT_SHORTCUTS = defaultShortcuts('mac')

vi.mock('../../src/renderer/src/components/Board', () => ({
  Board: () => createElement('div', { 'data-testid': 'board' }),
  NewTaskButton: () => null
}))
vi.mock('../../src/renderer/src/components/ChatView', () => ({
  ChatView: () => createElement('div', { 'data-testid': 'chat' })
}))
vi.mock('../../src/renderer/src/components/PreviewPanel', () => ({
  PreviewPanel: () => createElement('div', { 'data-testid': 'browser' })
}))
vi.mock('../../src/renderer/src/components/TitleBar', () => ({ TitleBar: () => null }))

beforeEach(() => {
  useMoly.setState(useMoly.getInitialState(), true)
  stubResizeObserver()
  stubScrollIntoView()
  mockMoly({ openSession: async () => {}, getOptions: async () => [] })
})

function key(key: string, target: EventTarget = window, shiftKey = false): KeyboardEvent {
  const event = new KeyboardEvent('keydown', {
    key,
    metaKey: true,
    shiftKey,
    bubbles: true,
    cancelable: true
  })
  act(() => target.dispatchEvent(event))
  return event
}

function setup(): ReturnType<typeof defaultState> {
  const state = defaultState()
  for (let i = 1; i < 9; i++) createSpace(state, `Space ${i + 1}`)
  for (const [i, space] of state.spaces.entries()) {
    space.sidebarOrder = 9 - i
    const project = addProject(state, `/repo${i}`, space.id)
    state.tasks.push(taskOf(`task${i}`, { projectId: project.id }))
    state.sessions.push(sessionOf(`session${i}`, { taskId: `task${i}` }))
  }
  useMoly.setState({ state })
  return state
}

it('⌘1–⌘9 follow tab order and use the same destination as clicking a space; ⌘0 opens Board', () => {
  const state = setup()
  render(createElement(App))
  for (let i = 0; i < 9; i++) {
    const space = state.spaces[8 - i]
    act(() => selectSpace(space.id))
    const selected = useMoly.getState().selectedSessionId
    act(() => useMoly.setState({ selectedSpaceId: null, selectedSessionId: null }))
    expect(key(String(i + 1)).defaultPrevented).toBe(true)
    expect(useMoly.getState().selectedSpaceId).toBe(space.id)
    expect(useMoly.getState().selectedSessionId).toBe(selected)
  }
  key('0')
  expect(useMoly.getState().selectedSessionId).toBeNull()
  expect(key('1', window, true).defaultPrevented).toBe(false)
})

it('space shortcuts restore last open, then urgent, then Board for an empty space', () => {
  const state = setup()
  state.sessions.push(sessionOf('urgent', { taskId: 'task8', status: 'error' }))
  state.settings.openedSessions = ['session8']
  render(createElement(App))
  key('1')
  expect(useMoly.getState().selectedSessionId).toBe('session8')
  act(() =>
    useMoly.setState({ state: { ...state, settings: { ...state.settings, openedSessions: [] } } })
  )
  key('1')
  expect(useMoly.getState().selectedSessionId).toBe('urgent')
  act(() => useMoly.setState({ state: { ...state, sessions: [] } }))
  key('1')
  expect(useMoly.getState().selectedSessionId).toBeNull()
})

it('shows current bindings in Board and space hover labels, including after reorder and remap', () => {
  const state = setup()
  state.settings.shortcuts.space1 = 'Control+j'
  state.settings.shortcuts.board = 'Meta+b'
  const { container } = render(createElement(App))
  const tabs = container.querySelector('.space-tabs')
  if (!tabs) throw new Error('Missing space tabs')
  expect(button(tabs, 'Space 9').title).toBe('Space 9 · ⌃J')
  expect(button(container, t('sidebar.boardAll')).title).toBe(`${t('sidebar.boardAll')} · ⌘B`)
  key('b')
  expect(useMoly.getState().selectedSessionId).toBeNull()
})

it('lists every binding, captures changes without navigation, refuses duplicates and resets all', async () => {
  const state = setup()
  const update = vi.fn(async (patch) => {
    Object.assign(state.settings, patch)
    return state
  })
  const recording = vi.fn(async () => {})
  mockMoly({ updateSettings: update, setShortcutRecording: recording })
  const { container, rerender, unmount } = render(createElement(ShortcutsSettings, { state }))
  expect(container.querySelectorAll('[aria-pressed]')).toHaveLength(
    Object.keys(DEFAULT_SHORTCUTS).length
  )
  expect(container.textContent).toContain('Show or hide background work')
  const first = button(
    container,
    `Space 9 · ${shortcutLabel(state.settings.shortcuts.space1, 'mac')}`
  )
  await click(first)
  expect(recording).toHaveBeenCalledWith(true)
  key('2', first)
  expect(container.querySelector('[role="alert"]')?.textContent).toBe(
    t('shortcuts.conflict', { owner: 'Space 8' })
  )
  expect(update).not.toHaveBeenCalled()
  key('q', first)
  expect(container.querySelector('[role="alert"]')?.textContent).toBe(
    t('shortcuts.conflict', { owner: t('shortcuts.nativeMenu') })
  )
  expect(update).not.toHaveBeenCalled()
  key('j', first)
  expect(update).toHaveBeenLastCalledWith({ shortcuts: { ...DEFAULT_SHORTCUTS, space1: 'Meta+j' } })
  expect(recording).toHaveBeenLastCalledWith(false)
  rerender(createElement(ShortcutsSettings, { state }))
  expect(button(container, 'Space 9 · ⌘J')).toBeDefined()
  await click(button(container, t('shortcuts.reset')))
  expect(update).toHaveBeenLastCalledWith({ shortcuts: DEFAULT_SHORTCUTS })
  await click(button(container, 'Space 9 · ⌘J'))
  unmount()
  expect(recording).toHaveBeenLastCalledWith(false)
})

it('uses remapped space, Board, palette, sidebar and back bindings immediately', async () => {
  const state = setup()
  state.settings.shortcuts = {
    ...DEFAULT_SHORTCUTS,
    space1: 'Meta+j',
    board: 'Meta+b',
    palette: 'Meta+p',
    sidebar: 'Meta+s',
    back: 'Meta+u'
  }
  const update = vi.fn(async () => state)
  mockMoly({
    getAbout: async () => null,
    updateSettings: update,
    openSession: async () => {},
    getOptions: async () => []
  })
  render(createElement(App))
  key('1')
  expect(useMoly.getState().selectedSessionId).toBeNull()
  key('j')
  expect(useMoly.getState().selectedSessionId).toBe('session8')
  key('b')
  expect(useMoly.getState().selectedSessionId).toBeNull()
  key('s')
  expect(update).toHaveBeenCalledWith({ sidebarCollapsed: true })
  act(() =>
    useMoly.setState({
      settingsView: 'shortcuts',
      settingsHistory: [
        {
          settingsView: 'changelog',
          settingsSpaceId: null,
          settingsProjectId: null,
          settingsFocus: null
        }
      ]
    })
  )
  key('u')
  expect(useMoly.getState().settingsView).toBe('changelog')
  key('p')
  expect(useMoly.getState().paletteOpen).toBe(true)
  expect(SPACE_SHORTCUTS).toHaveLength(9)
})

it('shows shortcut rows only for existing spaces', () => {
  const state = defaultState()
  const { container } = render(createElement(ShortcutsSettings, { state }))
  expect(container.querySelectorAll('button[aria-pressed]')).toHaveLength(state.spaces.length + 10)
  expect(container.textContent).not.toContain('Space 2')
})

it('reuses hidden space bindings and saves a valid, reloadable mapping', async () => {
  const state = defaultState()
  const update = vi
    .fn<(patch: { shortcuts: typeof DEFAULT_SHORTCUTS }) => Promise<typeof state>>()
    .mockResolvedValue(state)
  mockMoly({ updateSettings: update, setShortcutRecording: async () => {} })
  const { container } = render(createElement(ShortcutsSettings, { state }))
  const target = button(container, `${t('shortcuts.board')} · ⌘0`)
  await click(target)
  key('9', target)
  expect(container.querySelector('[role="alert"]')).toBeNull()
  expect(update).toHaveBeenCalledWith({
    shortcuts: { ...DEFAULT_SHORTCUTS, board: 'Meta+9', space9: 'Meta+0' }
  })
  const shortcuts = update.mock.calls[0]?.[0]?.shortcuts
  expect(validShortcuts(shortcuts, 'mac')).toBe(true)
  expect(
    parseState(JSON.stringify({ ...state, settings: { ...state.settings, shortcuts } }))?.settings
      .shortcuts
  ).toEqual(shortcuts)
})

it.each(['Escape', 'blur'])(
  'clears a conflict warning when recording ends with %s',
  async (end) => {
    const state = defaultState()
    mockMoly({ setShortcutRecording: async () => {} })
    const { container } = render(createElement(ShortcutsSettings, { state }))
    const target = button(container, `${t('shortcuts.board')} · ⌘0`)
    await click(target)
    key('k', target)
    expect(container.querySelector('[role="alert"]')?.textContent).toBe(
      t('shortcuts.conflict', { owner: t('shortcuts.palette') })
    )
    if (end === 'Escape') key('Escape', target)
    else act(() => target.dispatchEvent(new FocusEvent('focusout', { bubbles: true })))
    expect(target.getAttribute('aria-pressed')).toBe('false')
    expect(container.querySelector('[role="alert"]')).toBeNull()
  }
)

it('changes chat text in bounded 10% steps, shows a temporary notice, and preserves Board on ⌘0', async () => {
  vi.useFakeTimers()
  try {
    setup()
    const update = vi.fn(async () => defaultState())
    mockMoly({ updateSettings: update, openSession: async () => {}, getOptions: async () => [] })
    const { container, unmount } = render(createElement(App))
    expect(key('=', window).defaultPrevented).toBe(true)
    expect(key('+', window, true).defaultPrevented).toBe(true)
    expect(useMoly.getState().state?.settings.chatTextSize).toBe(120)
    expect(container.textContent).toContain('Chat text 120%')
    expect(container.querySelector('[role="status"]')?.className).toBe(
      'pointer-events-none fixed top-14 left-1/2 z-50 -translate-x-1/2 rounded-md bg-fg px-3 py-[7px] text-xs text-bg shadow-pop'
    )
    for (let i = 0; i < 20; i++) key('+')
    expect(useMoly.getState().state?.settings.chatTextSize).toBe(200)
    for (let i = 0; i < 20; i++) key('-')
    expect(useMoly.getState().state?.settings.chatTextSize).toBe(80)
    act(() =>
      window.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: '0',
          code: 'Digit0',
          metaKey: true,
          altKey: true,
          bubbles: true
        })
      )
    )
    expect(useMoly.getState().state?.settings.chatTextSize).toBe(100)
    key('+')
    act(() => apply({ type: 'reset-chat-text-size' }))
    expect(update).toHaveBeenLastCalledWith({ chatTextSize: 100 })
    key('0')
    expect(useMoly.getState().selectedSessionId).toBeNull()
    expect(container.querySelector('[data-testid="board"]')?.closest('.chat-text')).toBeNull()
    act(() => vi.advanceTimersByTime(1500))
    expect(container.textContent).not.toContain('Chat text 100%')
    key('+')
    unmount()
    expect(vi.getTimerCount()).toBe(0)
  } finally {
    vi.useRealTimers()
  }
})

it.each(CHAT_TEXT_ACTIONS)('lists and remaps %s in Settings', async (action) => {
  const state = setup()
  const update = vi.fn(async () => state)
  mockMoly({ updateSettings: update, setShortcutRecording: async () => {} })
  const { container, unmount } = render(createElement(ShortcutsSettings, { state }))
  const target = button(
    container,
    `${t(`shortcuts.${action}`)} · ${shortcutLabel(state.settings.shortcuts[action], 'mac')}`
  )
  await click(target)
  key('j', target)
  const shortcuts = { ...DEFAULT_SHORTCUTS, [action]: 'Meta+j' }
  expect(update).toHaveBeenCalledWith({ shortcuts })
  unmount()
  useMoly.setState({
    state: { ...state, settings: { ...state.settings, chatTextSize: 150, shortcuts } }
  })
  render(createElement(App))
  key('j')
  expect(update).toHaveBeenLastCalledWith({
    chatTextSize: action === 'chatTextIncrease' ? 160 : action === 'chatTextDecrease' ? 140 : 100
  })
})

it('reports a failed chat text size save', async () => {
  setup()
  mockMoly({
    updateSettings: async () => {
      throw new Error('Could not save settings')
    }
  })
  render(createElement(App))
  await act(async () => {
    key('+')
  })
  expect(useMoly.getState().state?.settings.chatTextSize).toBe(100)
  expect(useMoly.getState().appError).toBe('Could not save settings')
})

it('keeps a newer chat text size when an earlier save fails', async () => {
  const state = setup()
  const update = vi
    .fn()
    .mockRejectedValueOnce(new Error('Could not save settings'))
    .mockResolvedValue(state)
  mockMoly({ updateSettings: update })
  render(createElement(App))
  await act(async () => {
    key('+')
    key('+')
  })
  expect(update.mock.calls).toEqual([[{ chatTextSize: 110 }], [{ chatTextSize: 120 }]])
  expect(useMoly.getState().state?.settings.chatTextSize).toBe(120)
  expect(useMoly.getState().appError).toBe('Could not save settings')
})

it.each([null, 'shortcuts'] as const)(
  'leaves the Board and Settings outside chat scaling (%s)',
  (settingsView) => {
    setup()
    useMoly.setState({ selectedSessionId: null, settingsView })
    mockMoly({ updateSettings: async () => defaultState() })
    const { container } = render(createElement(App))
    key('+')
    expect(useMoly.getState().state?.settings.chatTextSize).toBe(110)
    expect(container.querySelector('.chat-text')).toBeNull()
    expect(container.querySelector<HTMLElement>('.window-frame')?.style.zoom).toBe('')
  }
)

function controlTab(target: EventTarget = window, shiftKey = false): KeyboardEvent {
  const event = new KeyboardEvent('keydown', {
    key: 'Tab',
    ctrlKey: true,
    shiftKey,
    bubbles: true,
    cancelable: true
  })
  act(() => target.dispatchEvent(event))
  return event
}

function releaseControl(): void {
  act(() => {
    window.dispatchEvent(new KeyboardEvent('keyup', { key: 'Control', bubbles: true }))
  })
}

type Receive = (event: { type: string; step?: number }) => void

function switcherSetup(): { receive: Receive } {
  const state = setup()
  state.sessions.push(
    sessionOf('extra', { taskId: 'task0' }),
    sessionOf('third', { taskId: 'task0', lastActiveAt: '2000-01-01' })
  )
  const handle: { receive: Receive } = { receive: () => {} }
  mockMoly({
    getAbout: async () => null,
    openSession: async () => {},
    getOptions: async () => [],
    onEvent: (listener: Receive) => {
      handle.receive = listener
      return () => {}
    }
  })
  render(createElement(App))
  act(() => select('session0'))
  act(() => select('extra'))
  return handle
}

const listed = (): HTMLElement | null => document.querySelector('[role="listbox"]')

it('a quick ⌃Tab tap flips to the last viewed session and back, without showing the list', () => {
  const preview = switcherSetup()
  const composer = document.body.appendChild(document.createElement('textarea'))
  expect(controlTab(composer).defaultPrevented).toBe(true)
  releaseControl()
  expect(useMoly.getState().selectedSessionId).toBe('session0')
  controlTab()
  releaseControl()
  expect(useMoly.getState().selectedSessionId).toBe('extra')
  act(() => preview.receive({ type: 'session-switch', step: 1 }))
  act(() => preview.receive({ type: 'session-switch-end' }))
  expect(useMoly.getState().selectedSessionId).toBe('session0')
  expect(listed()).toBeNull()
})

it('holding ⌃ shows the list after the delay; Tab, ⇧Tab and release choose, Esc and blur stay', () => {
  vi.useFakeTimers()
  try {
    switcherSetup()
    controlTab()
    expect(listed()).toBeNull()
    act(() => vi.advanceTimersByTime(SWITCHER_DELAY_MS))
    expect(listed()?.querySelectorAll('[role="option"]')).toHaveLength(3)
    const rows = [...(listed()?.querySelectorAll('[role="option"]') ?? [])]
    expect(rows.indexOf(listed()?.querySelector('[aria-selected="true"]') as Element)).toBe(1)
    controlTab()
    controlTab(window, true)
    releaseControl()
    expect(useMoly.getState().selectedSessionId).toBe('session0')
    expect(listed()).toBeNull()

    controlTab()
    act(() => vi.advanceTimersByTime(SWITCHER_DELAY_MS))
    const escape = new KeyboardEvent('keydown', {
      key: 'Escape',
      ctrlKey: true,
      bubbles: true,
      cancelable: true
    })
    act(() => window.dispatchEvent(escape))
    expect(escape.defaultPrevented).toBe(true)
    releaseControl()
    expect(useMoly.getState().selectedSessionId).toBe('session0')

    controlTab()
    act(() => vi.advanceTimersByTime(SWITCHER_DELAY_MS))
    act(() => window.dispatchEvent(new Event('blur')))
    expect(listed()).toBeNull()
    releaseControl()
    expect(useMoly.getState().selectedSessionId).toBe('session0')
  } finally {
    vi.useRealTimers()
  }
})

it('refuses a session switcher binding with Shift or one whose Shift form is taken', async () => {
  const state = setup()
  state.settings.shortcuts = { ...DEFAULT_SHORTCUTS, board: 'Alt+Shift+j' }
  const update = vi.fn(async () => state)
  mockMoly({ updateSettings: update, setShortcutRecording: async () => {} })
  const { container } = render(createElement(ShortcutsSettings, { state }))
  const row = button(container, `${t('shortcuts.sessionSwitch')} · ⌃Tab`)
  await click(row)
  controlTab(row, true)
  expect(container.querySelector('[role="alert"]')?.textContent).toBe(
    t('shortcuts.sessionSwitchShift')
  )
  const altJ = new KeyboardEvent('keydown', { key: 'j', code: 'KeyJ', altKey: true, bubbles: true })
  act(() => row.dispatchEvent(altJ))
  expect(container.querySelector('[role="alert"]')?.textContent).toBe(
    t('shortcuts.conflict', { owner: t('shortcuts.board') })
  )
  expect(update).not.toHaveBeenCalled()
})

it('on Windows refuses a Ctrl+Alt recording, labels with Ctrl and resets to the Windows defaults', async () => {
  const state = defaultState()
  state.settings.shortcuts = defaultShortcuts('windows')
  const update = vi.fn(async () => state)
  mockMoly({ platform: 'windows', updateSettings: update, setShortcutRecording: async () => {} })
  const { container } = render(createElement(ShortcutsSettings, { state }))
  const row = button(container, `${t('shortcuts.palette')} · Ctrl+K`)
  await click(row)
  act(() =>
    row.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'q',
        code: 'KeyQ',
        ctrlKey: true,
        altKey: true,
        bubbles: true
      })
    )
  )
  expect(container.querySelector('[role="alert"]')?.textContent).toBe(t('shortcuts.typesText'))
  expect(update).not.toHaveBeenCalled()
  act(() =>
    row.dispatchEvent(new KeyboardEvent('keydown', { key: 'j', ctrlKey: true, bubbles: true }))
  )
  expect(update).toHaveBeenLastCalledWith({
    shortcuts: { ...defaultShortcuts('windows'), palette: 'Control+j' }
  })
  await click(button(container, t('shortcuts.reset')))
  expect(update).toHaveBeenLastCalledWith({ shortcuts: defaultShortcuts('windows') })
})

it('formats readable shortcut names and optional tooltip bindings for the window platform', () => {
  expect(shortcutTooltip('Work', 'Control+arrowleft')).toBe('Work · ⌃←')
  expect(shortcutTooltip('Search', 'Meta+space')).toBe('Search · ⌘Space')
  expect(shortcutTooltip('Tenth space', undefined)).toBe('Tenth space')
  mockMoly({ platform: 'windows' })
  expect(shortcutTooltip('Search', 'Control+k')).toBe('Search · Ctrl+K')
})
