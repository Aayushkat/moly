// @vitest-environment jsdom
import { act, createElement } from 'react'
import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { defaultState } from '../../src/main/store'
import type { PinsState } from '../../src/shared/frontend-mode'
import { MIN_PREVIEW_WIDTH, type MolyEvent, type PreviewState } from '../../src/shared/types'
import { PreviewPanel } from '../../src/renderer/src/components/PreviewPanel'
import { MIN_URL_WIDTH, rowWidth } from '../../src/renderer/src/preview-fold'
import { apply, selectCreated, useMoly } from '../../src/renderer/src/store'
import { sessionOf, taskOf } from '../fixtures/session'
import { button, click, flush, get, mockMoly, render } from '../fixtures/dom'

const observers: Array<() => void> = []
let barWidth = 600
let extraWidth = 160
const bounds = vi.fn().mockResolvedValue(undefined)
const task = taskOf('task')
const pins: PinsState = {
  sessionId: 's',
  open: false,
  picker: null,
  frozen: null,
  pins: [],
  activePinId: null,
  notice: null
}
const capture = vi.fn().mockResolvedValue(null)
const frames = new Map<number, FrameRequestCallback>()
let frameId = 0
const snapshot = {
  url: 'data:image/png;base64,cGFnZQ==',
  bounds: { x: 105, y: 0, width: 390, height: 400 }
}
const api = {
  capturePreview: capture,
  setPreviewBounds: bounds,
  getPins: vi.fn().mockResolvedValue(pins),
  onEvent: () => () => {}
}
const state = defaultState()
state.tasks = [task]
state.sessions = [sessionOf('s', { taskId: task.id }), sessionOf('other', { taskId: task.id })]
const preview: PreviewState = {
  sessionId: 's',
  url: null,
  partition: 'persist:space-default',
  open: true,
  title: '',
  loading: false,
  error: null,
  driven: true,
  placement: 'panel',
  device: null,
  deviceClamped: false
}
const panel = (value = preview): React.JSX.Element =>
  createElement(PreviewPanel, { task, state, preview: value })
beforeEach(() => {
  bounds.mockClear()
  capture.mockReset().mockResolvedValue(null)
  frames.clear()
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    frames.set(++frameId, callback)
    return frameId
  })
  vi.stubGlobal('cancelAnimationFrame', (id: number) => frames.delete(id))
  observers.length = 0
  useMoly.setState({ ...useMoly.getInitialState(), selectedSessionId: 's' }, true)
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(callback: () => void) {
        observers.push(callback)
      }
      observe = vi.fn()
      disconnect = vi.fn()
    }
  )
  barWidth = 600
  extraWidth = 160
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
    this: HTMLElement
  ) {
    const width = this.classList.contains('pv-bar')
      ? barWidth
      : this.hasAttribute('data-fold-extra')
        ? extraWidth
        : 600
    return {
      x: 10,
      y: 20,
      width,
      height: 400,
      top: 20,
      left: 10,
      bottom: 420,
      right: 10 + width,
      toJSON: () => ({})
    }
  })
  mockMoly(api)
})
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})
it('hides for dialogs, restores after closing, and clears bounds on unmount', async () => {
  const view = render(panel({ ...preview, url: 'http://localhost:3000/' }))
  expect(bounds).toHaveBeenLastCalledWith('s', { x: 10, y: 20, width: 600, height: 400 })
  const dialog = document.createElement('dialog')
  dialog.open = true
  document.body.append(dialog)
  await flush()
  expect(bounds).toHaveBeenLastCalledWith('s', null)
  dialog.remove()
  await flush()
  expect(bounds).toHaveBeenLastCalledWith('s', { x: 10, y: 20, width: 600, height: 400 })
  view.unmount()
  expect(bounds).toHaveBeenLastCalledWith('s', null)
})
it('uses the latest agent message from any session of the task for the dev-server chip', () => {
  apply({
    type: 'chat',
    sessionId: 'other',
    item: {
      kind: 'agent',
      id: 'b',
      turnId: 't',
      content: [{ type: 'text', text: 'http://localhost:9000/' }]
    }
  })
  const { container } = render(panel())
  expect(button(container, 'Open http://localhost:9000/')).toBeDefined()
  expect(container.textContent).toContain('The dev server runs at http://localhost:9000/.')
  expect(container.textContent).not.toContain(
    'When an agent starts a dev server, its address shows up in the bar above.'
  )
  expect(container.textContent).toContain('Driven by')
  expect(container.textContent).not.toContain('waiting')
})
it('returns from full window on Escape and saves keyboard resizing', async () => {
  const updateSettings = vi.fn().mockResolvedValue(undefined)
  mockMoly({ ...api, updateSettings })
  const { container } = render(panel())
  await click(get(container, 'button[aria-label="Full window"]'))
  expect(get(container, 'button[aria-label="Return to panel"]')).toBeDefined()
  act(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })))
  expect(get(container, 'button[aria-label="Full window"]')).toBeDefined()
  const separator = container.querySelector('[role="separator"]')
  act(() =>
    separator?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }))
  )
  expect(updateSettings).toHaveBeenCalledWith({ previewWidth: 620 })
})
it('shows navigation errors and offers docking when detached', async () => {
  const dockPreview = vi.fn().mockResolvedValue(preview)
  mockMoly({
    ...api,
    dockPreview,
    navigatePreview: vi.fn().mockRejectedValue(new Error('Invalid URL'))
  })
  const view = render(panel())
  await act(async () =>
    get(view.container, 'form').dispatchEvent(
      new Event('submit', { bubbles: true, cancelable: true })
    )
  )
  expect(view.container.querySelector('[role="alert"]')?.textContent).toBe('Invalid URL')
  view.rerender(panel({ ...preview, placement: 'window' }))
  expect(bounds).toHaveBeenLastCalledWith('s', null)
  await click(button(view.container, 'Bring back'))
  expect(dockPreview).toHaveBeenCalledWith('s')
})

it('hides the native view and shows the empty state without a page', () => {
  const { container } = render(panel())
  expect(bounds).toHaveBeenLastCalledWith('s', null)
  expect(container.textContent).toContain('No page open')
})

it('shows an asynchronous failure even with a previously loaded page', () => {
  const { container } = render(
    panel({ ...preview, url: 'https://example.com', error: 'The preview page could not load' })
  )
  expect(container.querySelector('[role="alert"]')?.textContent).toBe(
    'The preview page could not load'
  )
  expect(container.querySelector('[role="alert"]')?.classList.contains('border-b')).toBe(true)
})
it('leaves full window only for Escape from its own preview', async () => {
  let receive: (event: MolyEvent) => void = () => {}
  const unsubscribe = vi.fn()
  mockMoly({
    ...api,
    onEvent: (listener: typeof receive) => {
      receive = listener
      return unsubscribe
    }
  })
  const view = render(panel())
  await click(button(view.container, 'Full window'))
  act(() => receive({ type: 'preview-escape', sessionId: 'another' }))
  expect(button(view.container, 'Return to panel')).toBeDefined()
  act(() => receive({ type: 'preview-escape', sessionId: 's' }))
  expect(button(view.container, 'Full window')).toBeDefined()
  view.unmount()
  expect(unsubscribe).toHaveBeenCalledOnce()
})
it('keeps the dev-server chip after transcript eviction before mounting', () => {
  apply({ type: 'state', state })
  apply({
    type: 'chat',
    sessionId: 's',
    item: {
      kind: 'agent',
      id: 'a',
      turnId: 't',
      content: [{ type: 'text', text: 'http://localhost:9000/' }]
    }
  })
  selectCreated('other')
  expect(useMoly.getState().chats.s).toBeUndefined()
  const { container } = render(panel())
  expect(button(container, 'Open http://localhost:9000/')).toBeDefined()
  expect(container.textContent).toContain('The dev server runs at http://localhost:9000/.')
  expect(container.textContent).not.toContain(
    'When an agent starts a dev server, its address shows up in the bar above.'
  )
})

it('selects device presets, shows the clamped notice, and displays browser refusal', async () => {
  const setPreviewDevice = vi.fn().mockResolvedValue(preview)
  const openPreviewInBrowser = vi
    .fn()
    .mockRejectedValue(new Error('Only http and https pages open in the browser'))
  mockMoly({ ...api, setPreviewDevice, openPreviewInBrowser })
  const view = render(panel({ ...preview, device: 'tablet', deviceClamped: true }))
  expect(view.container.textContent).toContain(
    'Tablet needs 820 px; widen the panel or use Full window'
  )
  expect(button(view.container, 'Tablet').getAttribute('aria-pressed')).toBe('true')
  await click(button(view.container, 'Phone'))
  expect(setPreviewDevice).toHaveBeenLastCalledWith('s', 'phone')
  await click(button(view.container, 'Desktop'))
  expect(setPreviewDevice).toHaveBeenLastCalledWith('s', null)
  await click(get(view.container, 'button[aria-label="Open in browser"]'))
  expect(openPreviewInBrowser).toHaveBeenCalledWith('s')
  expect(view.container.querySelector('[role="alert"]')?.textContent).toBe(
    'Only http and https pages open in the browser'
  )
  view.rerender(panel({ ...preview, device: null, deviceClamped: false }))
  expect(view.container.textContent).not.toContain('needs 820 px')
})
const resizeBar = (width: number): void => {
  barWidth = width
  act(() => observers.forEach((callback) => callback()))
}
const present = (container: HTMLElement, name: string): boolean =>
  container.querySelector(`button[aria-label="${name}"]`) !== null
const MORE = 'More preview actions'
const menuItem = (container: HTMLElement, name: string): HTMLElement => {
  const found = [...container.querySelectorAll('[role^="menuitem"]')].find(
    (element) => element.textContent?.trim() === name
  )
  if (!(found instanceof HTMLElement)) throw new Error(`No menu item: ${name}`)
  return found
}
const OPEN_PAGE = { ...preview, url: 'http://localhost:3000/' }
it('keeps the always-visible controls at the narrowest width and folds the rest into the menu', () => {
  const { container } = render(panel(OPEN_PAGE))
  resizeBar(MIN_PREVIEW_WIDTH)
  for (const name of [
    'Back',
    'Forward',
    'Reload',
    'Open in browser',
    'Full window',
    'Close preview',
    MORE
  ]) {
    expect(present(container, name)).toBe(true)
  }
  expect(container.querySelector('input[aria-label="Preview URL"]')).not.toBeNull()
  for (const name of ['Separate window', 'Phone', 'Dark']) {
    expect(present(container, name)).toBe(false)
  }
})
it('folds in order and widening brings the controls back', () => {
  const { container } = render(panel(OPEN_PAGE))
  resizeBar(rowWidth(2, []))
  expect(present(container, 'Open in browser')).toBe(true)
  expect(present(container, 'Separate window')).toBe(false)
  expect(present(container, 'Full window')).toBe(true)
  expect(present(container, 'Dark')).toBe(false)
  expect(present(container, 'Phone')).toBe(true)
  resizeBar(rowWidth(3, []))
  expect(present(container, 'Open in browser')).toBe(true)
  expect(present(container, 'Full window')).toBe(true)
  expect(present(container, 'Phone')).toBe(false)
  expect(button(container, 'Frontend')).toBeDefined()
  resizeBar(1200)
  expect(present(container, MORE)).toBe(false)
  expect(present(container, 'Open in browser')).toBe(true)
  expect(present(container, 'Full window')).toBe(true)
  expect(button(container, 'Frontend')).toBeDefined()
})
it('runs every hidden action from the menu and marks the chosen device, scheme and Frontend', async () => {
  const calls = {
    setPreviewDevice: vi.fn().mockResolvedValue(undefined),
    setPreviewColorScheme: vi.fn().mockResolvedValue(undefined),
    detachPreview: vi.fn().mockResolvedValue(undefined),
    setFrontendOpen: vi.fn().mockResolvedValue(undefined)
  }
  mockMoly({ ...api, ...calls })
  const { container } = render(panel({ ...OPEN_PAGE, device: 'phone' }))
  resizeBar(rowWidth(4, []))
  const item = (name: string): HTMLElement => menuItem(container, name)
  const reopen = async (): Promise<void> => {
    await click(button(container, MORE))
  }
  await reopen()
  expect(item('Phone').getAttribute('aria-checked')).toBe('true')
  expect(item('Desktop').getAttribute('aria-checked')).toBe('false')
  expect(item('System').getAttribute('aria-checked')).toBe('true')
  expect(item('Frontend').getAttribute('aria-checked')).toBe('false')
  expect(item('Phone').querySelector('svg')).not.toBeNull()
  await click(item('Tablet'))
  expect(calls.setPreviewDevice).toHaveBeenCalledWith('s', 'tablet')
  expect(container.querySelector('[role="menu"]')).toBeNull()
  await reopen()
  await click(item('Dark'))
  expect(calls.setPreviewColorScheme).toHaveBeenCalledWith('s', 'dark')
  await reopen()
  await click(item('Separate window'))
  expect(calls.detachPreview).toHaveBeenCalledWith('s')
  await reopen()
  await click(item('Frontend'))
  expect(calls.setFrontendOpen).toHaveBeenCalledWith('s', true)
})
it('hides the page view while the menu is open so the menu is not covered', async () => {
  const { container } = render(panel(OPEN_PAGE))
  resizeBar(420)
  await click(button(container, MORE))
  expect(bounds).toHaveBeenLastCalledWith('s', null)
  await click(button(container, MORE))
  expect(bounds).toHaveBeenLastCalledWith('s', expect.objectContaining({ width: 600 }))
})
it('lets the address shrink to its minimum width', () => {
  const css = readFileSync('src/renderer/src/main.css', 'utf8')
  expect(css).toMatch(new RegExp(`\\.pv-url \\{[^}]*min-width: ${MIN_URL_WIDTH}px`))
})
it('closes the menu and shows the page again when widening unfolds every control', async () => {
  const { container } = render(panel(OPEN_PAGE))
  resizeBar(MIN_PREVIEW_WIDTH)
  await click(button(container, MORE))
  expect(bounds).toHaveBeenLastCalledWith('s', null)
  resizeBar(1200)
  expect(bounds).toHaveBeenLastCalledWith('s', expect.objectContaining({ width: 600 }))
  resizeBar(MIN_PREVIEW_WIDTH)
  expect(container.querySelector('[role="menu"]')).toBeNull()
})

const paint = (): void => {
  act(() => {
    const pending = [...frames.values()]
    frames.clear()
    pending.forEach((callback) => callback(0))
  })
}
it.each(['menu', 'dialog'])(
  'keeps the page live until the %s capture is painted, then restores it on close',
  async (overlay) => {
    const pending = Promise.withResolvers<typeof snapshot>()
    capture.mockReturnValue(pending.promise)
    const { container } = render(panel(OPEN_PAGE))
    resizeBar(420)
    bounds.mockClear()
    const dialog = document.createElement('dialog')
    if (overlay === 'menu') await click(button(container, MORE))
    else
      await act(async () => {
        document.body.append(dialog)
        dialog.open = true
      })
    expect(capture).toHaveBeenCalledWith('s')
    expect(bounds).not.toHaveBeenCalledWith('s', null)
    await act(async () => pending.resolve(snapshot))
    const image = get(container, 'img')
    expect(image.getAttribute('src')).toBe(snapshot.url)
    expect(image.style.left).toBe('105px')
    expect(image.style.width).toBe('390px')
    expect(image.style.height).toBe('400px')
    expect(bounds).not.toHaveBeenCalledWith('s', null)
    act(() => image.dispatchEvent(new Event('load')))
    paint()
    expect(bounds).not.toHaveBeenCalledWith('s', null)
    paint()
    expect(bounds).toHaveBeenLastCalledWith('s', null)
    if (overlay === 'menu') await click(button(container, MORE))
    else await act(async () => dialog.remove())
    expect(container.querySelector('img')).toBeNull()
    expect(bounds).toHaveBeenLastCalledWith('s', expect.objectContaining({ width: 600 }))
  }
)
it('keeps the plain background without an error when capture fails', async () => {
  capture.mockRejectedValue(new Error('capture failed'))
  const { container } = render(panel(OPEN_PAGE))
  resizeBar(420)
  await click(button(container, MORE))
  expect(capture).toHaveBeenCalledWith('s')
  expect(container.querySelector('img')).toBeNull()
  expect(container.querySelector('[role="alert"]')).toBeNull()
  expect(bounds).toHaveBeenLastCalledWith('s', null)
})
it('ignores a capture that completes after the menu closes', async () => {
  const pending = Promise.withResolvers<typeof snapshot>()
  capture.mockReturnValue(pending.promise)
  const { container } = render(panel(OPEN_PAGE))
  resizeBar(420)
  await click(button(container, MORE))
  expect(capture).toHaveBeenCalledWith('s')
  await click(button(container, MORE))
  await act(async () => pending.resolve(snapshot))
  expect(container.querySelector('img')).toBeNull()
  expect(bounds).toHaveBeenLastCalledWith('s', expect.objectContaining({ width: 600 }))
})

it('uses the plain background if the captured image cannot load', async () => {
  capture.mockResolvedValue(snapshot)
  const { container } = render(panel(OPEN_PAGE))
  resizeBar(420)
  await click(button(container, MORE))
  act(() => get(container, 'img').dispatchEvent(new Event('error')))
  expect(container.querySelector('img')).toBeNull()
  expect(container.querySelector('[role="alert"]')).toBeNull()
  expect(bounds).toHaveBeenLastCalledWith('s', null)
})
it('cancels the pending paint when the panel unmounts', async () => {
  capture.mockResolvedValue(snapshot)
  const view = render(panel(OPEN_PAGE))
  resizeBar(420)
  await click(button(view.container, MORE))
  act(() => get(view.container, 'img').dispatchEvent(new Event('load')))
  expect(frames.size).toBe(1)
  view.unmount()
  expect(frames.size).toBe(0)
  expect(bounds).toHaveBeenLastCalledWith('s', null)
})
it('keeps the same capture while a dialog outlives the menu', async () => {
  capture.mockResolvedValue(snapshot)
  const { container } = render(panel(OPEN_PAGE))
  resizeBar(420)
  await click(button(container, MORE))
  act(() => get(container, 'img').dispatchEvent(new Event('load')))
  paint()
  paint()
  const dialog = document.createElement('dialog')
  await act(async () => {
    document.body.append(dialog)
    dialog.open = true
  })
  await click(button(container, MORE))
  expect(capture).toHaveBeenCalledTimes(1)
  expect(container.querySelector('img')).not.toBeNull()
  expect(bounds).toHaveBeenLastCalledWith('s', null)
  await act(async () => dialog.remove())
  expect(container.querySelector('img')).toBeNull()
  expect(bounds).toHaveBeenLastCalledWith('s', expect.objectContaining({ width: 600 }))
})

it('keeps browser and full window actions on the toolbar at minimum width without a suggestion, and working', async () => {
  const openPreviewInBrowser = vi.fn().mockResolvedValue(undefined)
  mockMoly({ ...api, openPreviewInBrowser })
  const { container } = render(panel(OPEN_PAGE))
  resizeBar(MIN_PREVIEW_WIDTH)
  await click(button(container, MORE))
  const menu = get(container, 'div[role="menu"]')
  expect(menu.textContent).not.toContain('Open in browser')
  expect(menu.textContent).not.toContain('Full window')
  await click(button(container, MORE))
  await click(button(container, 'Open in browser'))
  expect(openPreviewInBrowser).toHaveBeenCalledWith('s')
  await click(button(container, 'Full window'))
  resizeBar(1200)
  expect(button(container, 'Return to panel').getAttribute('aria-pressed')).toBe('true')
  await click(button(container, 'Return to panel'))
  expect(button(container, 'Full window').getAttribute('aria-pressed')).toBe('false')
})

const suggest = (): void =>
  apply({
    type: 'chat',
    sessionId: 's',
    item: {
      kind: 'agent',
      id: 'a',
      turnId: 't',
      content: [{ type: 'text', text: 'http://localhost:9000/' }]
    }
  })

it('folds again when the full-window title appears without the bar resizing', async () => {
  const { container } = render(panel(OPEN_PAGE))
  resizeBar(rowWidth(0, []))
  expect(present(container, MORE)).toBe(false)
  await click(button(container, 'Full window'))
  expect(present(container, MORE)).toBe(true)
  expect(present(container, 'Close preview')).toBe(true)
})

it('moves navigation, browser and full window into the menu when the suggestion needs the room', async () => {
  const previewHistory = vi.fn().mockResolvedValue(undefined)
  const openPreviewInBrowser = vi.fn().mockResolvedValue(undefined)
  mockMoly({ ...api, previewHistory, openPreviewInBrowser })
  extraWidth = 200
  const { container } = render(panel())
  resizeBar(MIN_PREVIEW_WIDTH)
  expect(present(container, 'Back')).toBe(true)
  act(suggest)
  for (const name of ['Back', 'Forward', 'Reload', 'Open in browser', 'Full window']) {
    expect(present(container, name)).toBe(false)
  }
  expect(present(container, 'Close preview')).toBe(true)
  const item = async (name: string): Promise<HTMLElement> => {
    await click(button(container, MORE))
    return menuItem(container, name)
  }
  for (const [name, action] of [
    ['Back', 'back'],
    ['Forward', 'forward'],
    ['Reload', 'reload']
  ] as const) {
    await click(await item(name))
    expect(previewHistory).toHaveBeenLastCalledWith('s', action)
  }
  await click(await item('Open in browser'))
  expect(openPreviewInBrowser).toHaveBeenCalledWith('s')
  const full = await item('Full window')
  expect(full.getAttribute('aria-checked')).toBe('false')
  await click(full)
  expect(get(container, 'section').className).toContain('absolute')
  expect((await item('Full window')).getAttribute('aria-checked')).toBe('true')
})
