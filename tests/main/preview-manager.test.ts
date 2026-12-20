import { EventEmitter } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { BrowserWindow, NativeImage, WebContentsView } from 'electron'
import type { Mock } from 'vitest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { previewSessionIds } from '../../src/shared/session-preview'
import { StateStore } from '../../src/main/store'
import { sessionOf, taskOf } from '../fixtures/session'
import { ConsoleDigest } from '../../src/main/dev-server/console-digest'
import { PreviewManager } from '../../src/main/preview/preview-manager'
import { capturePreviewImage } from '../../src/main/preview/capture'

const { sessions, windows } = vi.hoisted(() => ({
  sessions: new Map<
    string,
    {
      getUserAgent: () => string
      setUserAgent: ReturnType<typeof vi.fn>
      setPermissionRequestHandler: ReturnType<typeof vi.fn>
      setPermissionCheckHandler: ReturnType<typeof vi.fn>
    } & EventEmitter
  >(),
  windows: [] as { close(): void; destroy: Mock }[]
}))
vi.mock('electron', () => ({
  session: {
    fromPartition: vi.fn((partition: string) => {
      if (!sessions.has(partition))
        sessions.set(
          partition,
          Object.assign(new EventEmitter(), {
            getUserAgent: () => 'MolyLab/0.1 Chrome/142 Electron/45',
            setUserAgent: vi.fn(),
            setPermissionRequestHandler: vi.fn(),
            setPermissionCheckHandler: vi.fn()
          })
        )
      return sessions.get(partition)
    })
  },
  WebContentsView: vi.fn(),
  BrowserWindow: class extends EventEmitter {
    constructor() {
      super()
      windows.push(this)
    }
    contentView = { addChildView: vi.fn(), removeChildView: vi.fn() }
    getContentBounds = (): Electron.Rectangle => ({ x: 0, y: 0, width: 800, height: 600 })
    hide = vi.fn()
    showInactive = vi.fn()
    destroy = vi.fn(() => this.emit('closed'))
    isDestroyed = (): boolean => false
    close = (): boolean => this.emit('close', { preventDefault: vi.fn() })
  }
}))

type FakeView = {
  webContents: EventEmitter & {
    id: number
    loadURL: Mock
    close: Mock
    isDestroyed: () => boolean
    setWindowOpenHandler: Mock
  }
  setVisible: Mock
  setBounds: Mock
}

let nextId = 1
function fakeView(): FakeView {
  const wc = Object.assign(new EventEmitter(), {
    id: nextId++,
    loadURL: vi.fn().mockResolvedValue(undefined),
    close: vi.fn(),
    isDestroyed: () => false,
    setWindowOpenHandler: vi.fn()
  })
  return { webContents: wc, setVisible: vi.fn(), setBounds: vi.fn() }
}

describe('PreviewManager', () => {
  let dir: string
  let store: StateStore
  let manager: PreviewManager
  let views: FakeView[]
  let partitions: string[]
  const emit = vi.fn()
  let hostFocused = true
  let hostDestroyed = false
  const host = {
    isFocused: () => {
      if (hostDestroyed) throw new Error('Object has been destroyed')
      return hostFocused
    },
    contentView: { addChildView: vi.fn(), removeChildView: vi.fn() },
    webContents: { getZoomFactor: () => 1.25 },
    isDestroyed: () => hostDestroyed
  }
  beforeEach(() => {
    vi.clearAllMocks()
    hostDestroyed = false
    sessions.clear()
    windows.length = 0
    dir = mkdtempSync(join(tmpdir(), 'moly-preview-'))
    store = new StateStore(join(dir, 'state.json'))
    store.update((s) => {
      s.projects = ['a', 'b'].map((id) => ({
        id,
        spaceId: id,
        name: id,
        slug: id,
        repoPath: '/repo',
        secrets: [],
        overrides: {}
      }))
      s.tasks = [
        taskOf('one', { projectId: 'a' }),
        taskOf('two', { projectId: 'b' }),
        taskOf('three', { projectId: 'a' })
      ]
      s.sessions = ['one', 'two', 'three'].map((id) =>
        sessionOf(id, {
          taskId: id,
          preview:
            id === 'one'
              ? { url: 'https://example.com', device: null, open: false, placement: 'panel' }
              : null
        })
      )
      s.sessions.push(sessionOf('sibling', { taskId: 'one' }))
    })
    views = []
    partitions = []
    manager = new PreviewManager({
      store,
      emit,
      showWindow: vi.fn(),
      hostWindow: () => host as unknown as BrowserWindow,
      createView: (partition) => {
        partitions.push(partition)
        const view = fakeView()
        views.push(view)
        return view as unknown as WebContentsView
      }
    })
  })
  afterEach(async () => {
    manager.disposeAll()
    await store.flush().catch(() => undefined)
    rmSync(dir, { recursive: true, force: true })
  })
  it('reports only errors with the current session and page, and removes the listener on close', () => {
    const listener = vi.fn()
    const stop = manager.onConsoleError(listener)
    manager.open('one')
    const wc = views[0].webContents
    Object.assign(wc, { getURL: () => 'http://localhost:3000/current' })
    wc.emit('console-message', { level: 'warning', message: 'warning' })
    wc.emit('console-message', {
      level: 'error',
      message: 'outside iframe',
      frame: { url: 'https://example.com/frame' }
    })
    expect(listener).not.toHaveBeenCalled()
    wc.emit('console-message', { level: 'error', message: 'Uncaught failure' })
    expect(listener).toHaveBeenLastCalledWith(
      'one',
      'http://localhost:3000/current',
      'Uncaught failure'
    )
    manager.moveSession('one', 'sibling')
    wc.emit('console-message', { level: 'error', message: 'Uncaught (in promise) failure' })
    expect(listener).toHaveBeenLastCalledWith(
      'sibling',
      'http://localhost:3000/current',
      'Uncaught (in promise) failure'
    )
    stop()
    wc.emit('console-message', { level: 'error', message: 'unsubscribed' })
    expect(listener).toHaveBeenCalledTimes(2)
    expect(wc.listenerCount('console-message')).toBe(1)
    manager.close('sibling')
    expect(wc.listenerCount('console-message')).toBe(0)
  })
  it('drops a pending digest on close even when the preview reopens within the window', () => {
    vi.useFakeTimers()
    const deliver = vi.fn()
    const digest = new ConsoleDigest({
      state: () => store.get(),
      notes: { deliver, withdraw: vi.fn(() => false) }
    })
    const stop = manager.onConsoleError((id, url, message) => digest.record(id, url, message))
    store.onChange(() => digest.reconcile())
    try {
      manager.navigate('one', 'http://localhost:3000')
      const wc = views[0].webContents
      Object.assign(wc, { getURL: () => 'http://localhost:3000' })
      wc.emit('console-message', { level: 'error', message: 'before close' })
      manager.close('one')
      manager.open('one')
      vi.advanceTimersByTime(30_000)
      expect(deliver).not.toHaveBeenCalled()
    } finally {
      stop()
      digest.dispose()
      vi.useRealTimers()
    }
  })
  it('keeps each session address, device and placement independent while sharing task cookies', () => {
    manager.open('one')
    expect(manager.get('sibling')).toBeNull()
    manager.navigate('sibling', 'http://localhost:3000/settings')
    manager.setDevice('one', 'phone')
    manager.detach('one')
    expect(manager.get('sibling')).toMatchObject({ device: null, placement: 'panel' })
    expect(manager.ensure('one')).not.toBe(manager.ensure('sibling'))
    expect(partitions[0]).toBe(partitions[1])
    manager.close('one')
    expect(manager.get('sibling')?.open).toBe(true)
  })
  it('restores each open session after restart and leaves untouched sessions closed', () => {
    store.update((state) => {
      state.sessions[0].preview = {
        url: 'https://example.com/settings',
        device: 'phone',
        placement: 'window',
        open: true
      }
      state.sessions[1].preview = {
        url: 'https://example.com/cart',
        device: 'tablet',
        placement: 'panel',
        open: true
      }
    })
    manager.restore()
    expect(manager.get('one')).toMatchObject({ device: 'phone', placement: 'window', open: true })
    expect(manager.get('two')).toMatchObject({ device: 'tablet', placement: 'panel', open: true })
    expect(manager.get('sibling')).toBeNull()
    expect(views[0].webContents.loadURL).toHaveBeenCalledWith('https://example.com/settings')
    expect(views[1].webContents.loadURL).toHaveBeenCalledWith('https://example.com/cart')
    manager.disposeAll()
    expect(store.get().sessions[0].preview?.open).toBe(true)
  })
  it('archiving a session closes its detached browser and removes its listeners', () => {
    store.onChange((state) => manager.reconcile(previewSessionIds(state)))
    manager.detach('one')
    manager.open('sibling')
    store.update((state) => {
      state.sessions[0].archivedAt = 'today'
    })
    expect(manager.get('one')).toBeNull()
    expect(views[0].webContents.close).toHaveBeenCalledOnce()
    expect(views[0].webContents.eventNames()).toEqual([])
    expect(windows[0].destroy).toHaveBeenCalledOnce()
    expect(manager.get('sibling')?.open).toBe(true)
    expect(() => manager.open('one')).toThrow('Open a page in the preview first')
  })
  it('moves a live detached browser to its successor without reloading it', () => {
    manager.navigate('one', 'https://example.com/settings?live=1#selection')
    views[0].webContents.emit('did-navigate', {}, 'https://example.com/settings?live=1#selection')
    manager.setDevice('one', 'phone')
    manager.detach('one')
    const contents = manager.webContentsFor('one')
    const saved = store.get().sessions[0].preview
    store.update((state) => {
      state.sessions[0].supersededBy = 'sibling'
      state.sessions[0].preview = null
      const next = state.sessions.find(({ id }) => id === 'sibling')
      if (next) next.preview = saved
    })
    manager.moveSession('one', 'sibling')
    manager.reconcile(previewSessionIds(store.get()))
    expect(manager.get('one')).toBeNull()
    expect(manager.webContentsFor('sibling')).toBe(contents)
    expect(manager.get('sibling')).toMatchObject({
      sessionId: 'sibling',
      open: true,
      device: 'phone',
      placement: 'window',
      url: 'https://example.com/settings?live=1#selection'
    })
    expect(views).toHaveLength(1)
    expect(views[0].webContents.close).not.toHaveBeenCalled()
    windows[0].close()
    expect(manager.get('sibling')?.placement).toBe('panel')
    views[0].webContents.emit('page-title-updated', {}, 'Successor page')
    expect(manager.get('sibling')?.title).toBe('Successor page')
  })

  it('restores saved page, device and placement after unarchiving', () => {
    store.onChange((state) => manager.reconcile(previewSessionIds(state)))
    manager.navigate('one', 'https://example.com/settings')
    views[0].webContents.emit('did-navigate', {}, 'https://example.com/settings')
    manager.setDevice('one', 'phone')
    manager.detach('one')
    const saved = store.get().sessions[0].preview
    store.update((state) => {
      state.sessions[0].archivedAt = 'today'
    })
    expect(manager.get('one')).toBeNull()
    expect(store.get().sessions[0].preview).toEqual(saved)
    store.update((state) => {
      state.sessions[0].archivedAt = null
    })
    expect(manager.get('one')).toMatchObject({ open: true, device: 'phone', placement: 'window' })
    expect(views[1].webContents.loadURL).toHaveBeenCalledWith('https://example.com/settings')
  })

  it('hides a detached browser on session switch and restores its original contents', () => {
    manager.select('one')
    const wc = manager.ensure('one')
    manager.detach('one')
    manager.select('sibling')
    expect(views[0].setVisible).toHaveBeenLastCalledWith(false)
    expect(manager.get('sibling')).toBeNull()
    manager.select('one')
    expect(views[0].setVisible).toHaveBeenLastCalledWith(true)
    expect(manager.ensure('one')).toBe(wc)
    expect(manager.get('one')?.placement).toBe('window')
  })
  it('captures only the requested session page and keeps size and placement after closing', async () => {
    manager.detach('one')
    manager.setDevice('one', 'phone')
    manager.open('sibling')
    const first = { isEmpty: () => false } as NativeImage
    const second = { isEmpty: () => false } as NativeImage
    Object.assign(views[0].webContents, { capturePage: vi.fn().mockResolvedValue(first) })
    Object.assign(views[1].webContents, { capturePage: vi.fn().mockResolvedValue(second) })
    expect(await manager.capture('one', new AbortController().signal)).toBe(first)
    expect(await manager.capture('sibling', new AbortController().signal)).toBe(second)
    manager.close('one')
    expect(manager.open('one')).toMatchObject({ device: 'phone', placement: 'window' })
    expect(manager.get('sibling')).toMatchObject({ device: null, placement: 'panel', open: true })
  })
  it('keeps the device notice in place while a capture covers the hidden view', () => {
    manager.open('one')
    manager.setBounds('one', { x: 10, y: 20, width: 600, height: 400 })
    expect(manager.setDevice('one', 'tablet').deviceClamped).toBe(true)
    manager.setBounds('one', null)
    expect(manager.list().find((entry) => entry.sessionId === 'one')?.deviceClamped).toBe(true)
  })

  it('captures the visible device bounds without hiding the native page', async () => {
    manager.open('one')
    manager.setBounds('one', { x: 10, y: 20, width: 600, height: 400 })
    manager.setDevice('one', 'phone')
    const capturePage = vi
      .fn()
      .mockResolvedValue({ isEmpty: () => false, toDataURL: () => 'data:image/png;base64,page' })
    Object.assign(views[0].webContents, { capturePage })
    views[0].setVisible.mockClear()
    expect(await manager.captureOverlay('one')).toEqual({
      url: 'data:image/png;base64,page',
      bounds: { x: 105, y: 0, width: 390, height: 400 }
    })
    expect(views[0].setVisible).not.toHaveBeenCalled()
    vi.useFakeTimers()
    try {
      capturePage.mockRejectedValue(new Error('capture failed'))
      const result = manager.captureOverlay('one')
      await vi.advanceTimersByTimeAsync(1_500)
      expect(await result).toBeNull()
      expect(vi.getTimerCount()).toBe(0)
    } finally {
      vi.useRealTimers()
    }
    manager.setBounds('one', null)
    expect(await manager.captureOverlay('one')).toBeNull()
  })

  it('retries an empty overlay capture until a page image is available', async () => {
    vi.useFakeTimers()
    try {
      manager.open('one')
      manager.setBounds('one', { x: 0, y: 0, width: 600, height: 400 })
      const capturePage = vi
        .fn()
        .mockResolvedValueOnce({ isEmpty: () => true })
        .mockResolvedValue({ isEmpty: () => false, toDataURL: () => 'data:image/png;base64,page' })
      Object.assign(views[0].webContents, { capturePage })
      const result = manager.captureOverlay('one')
      await vi.advanceTimersByTimeAsync(100)
      expect(await result).toMatchObject({ url: 'data:image/png;base64,page' })
      expect(capturePage).toHaveBeenCalledTimes(2)
      expect(vi.getTimerCount()).toBe(0)
    } finally {
      vi.useRealTimers()
    }
  })

  it('sizes a never-selected preview before navigation and capture', async () => {
    manager.navigate('two', 'localhost:3000')
    const view = views[0]
    expect(view.setBounds).toHaveBeenCalledWith({ x: 0, y: 0, width: 1000, height: 750 })
    expect(view.setBounds.mock.invocationCallOrder[0]).toBeLessThan(
      view.webContents.loadURL.mock.invocationCallOrder[0]
    )
    expect(view.setBounds.mock.invocationCallOrder[0]).toBeLessThan(
      view.setVisible.mock.invocationCallOrder[
        view.setVisible.mock.calls.findIndex(([visible]) => visible === false)
      ]
    )
    expect(view.setVisible).toHaveBeenLastCalledWith(false)
    const image = { isEmpty: () => false } as NativeImage
    Object.assign(view.webContents, { capturePage: vi.fn().mockResolvedValue(image) })
    expect(await manager.capture('two', new AbortController().signal)).toBe(image)
  })
  it.each(['navigate', 'reload', 'back', 'page'] as const)(
    'keeps main-frame failures visible after %s',
    (action) => {
      manager.ensure('one')
      const wc = views[0].webContents
      Object.assign(wc, { reload: vi.fn(), navigationHistory: { goBack: vi.fn() } })
      wc.emit('did-navigate', {}, 'https://example.com')
      if (action === 'navigate') manager.navigate('one', 'http://localhost:9999')
      else if (action !== 'page') manager.history('one', action)
      wc.emit('did-start-navigation', { isMainFrame: true })
      wc.emit('did-fail-load', {}, -102, 'private detail', 'http://localhost:9999', true)
      wc.emit('did-stop-loading')
      expect(manager.get('one')).toMatchObject({
        error: 'The preview page could not load',
        url: 'http://localhost:9999',
        loading: false
      })
      wc.emit('did-start-navigation', { isMainFrame: false })
      expect(manager.get('one')?.error).not.toBeNull()
      wc.emit('did-start-navigation', { isMainFrame: true })
      expect(manager.get('one')?.error).toBeNull()
      wc.emit('did-fail-load', {}, -102, 'subframe', '', false)
      wc.emit('did-fail-load', {}, -3, 'aborted', '', true)
      expect(manager.get('one')?.error).toBeNull()
    }
  )
  it('cancels a download from the preview and reports it to the bar and the driver', () => {
    manager.ensure('one')
    const wc = views[0].webContents
    const blocked = vi.fn()
    const stop = manager.onDownloadBlocked('one', blocked)
    const event = { preventDefault: vi.fn() }
    const item = { getFilename: () => 'report.zip' }
    const [session] = sessions.values()
    session.emit('will-download', event, item, wc)
    expect(event.preventDefault).toHaveBeenCalledOnce()
    const message = 'report.zip is a download, and the preview does not save files'
    expect(manager.get('one')?.error).toBe(message)
    expect(blocked).toHaveBeenCalledExactlyOnceWith(message)
    stop()
    session.emit('will-download', event, item, wc)
    expect(blocked).toHaveBeenCalledTimes(1)
  })
  it('cancels a download from a preview popup and reports it to the bar', () => {
    manager.ensure('one')
    const popup = Object.assign(new EventEmitter(), {
      webContents: fakeView().webContents,
      destroy: vi.fn()
    })
    views[0].webContents.emit('did-create-window', popup)
    const event = { preventDefault: vi.fn() }
    const item = { getFilename: () => 'a.bin' }
    const [session] = sessions.values()
    session.emit('will-download', event, item, popup.webContents)
    expect(event.preventDefault).toHaveBeenCalledOnce()
    expect(manager.get('one')?.error).toBe(
      'a.bin is a download, and the preview does not save files'
    )
  })
  it('cancels a download from an unknown page without touching a bar', () => {
    manager.ensure('one')
    const event = { preventDefault: vi.fn() }
    const item = { getFilename: () => 'a.bin' }
    const [session] = sessions.values()
    session.emit('will-download', event, item, fakeView().webContents)
    expect(event.preventDefault).toHaveBeenCalledOnce()
    expect(manager.get('one')?.error).toBeNull()
  })
  it('forwards the session switch shortcut from the preview instead of the page', () => {
    manager.ensure('one')
    const wc = views[0].webContents
    emit.mockClear()
    const event = { preventDefault: vi.fn() }
    const controlTab = { type: 'keyDown', key: 'Tab', control: true, meta: false, alt: false }
    wc.emit('before-input-event', event, { ...controlTab, shift: false, isAutoRepeat: false })
    expect(event.preventDefault).toHaveBeenCalledOnce()
    expect(emit).toHaveBeenCalledExactlyOnceWith({ type: 'session-switch', step: 1 })
    wc.emit('before-input-event', event, { ...controlTab, shift: false, isAutoRepeat: true })
    expect(emit).toHaveBeenCalledOnce()
    wc.emit('before-input-event', event, { ...controlTab, shift: true, isAutoRepeat: false })
    expect(emit).toHaveBeenLastCalledWith({ type: 'session-switch', step: -1 })
  })
  it('cancels a switch when the preview loses focus to another app, not to the window', () => {
    manager.ensure('one')
    const wc = views[0].webContents
    emit.mockClear()
    wc.emit('blur')
    expect(emit).not.toHaveBeenCalled()
    hostFocused = false
    wc.emit('blur')
    expect(emit).toHaveBeenCalledExactlyOnceWith({ type: 'session-switch-cancel' })
    hostFocused = true
  })
  it('ignores a preview blur after the window is destroyed', () => {
    manager.ensure('one')
    const wc = views[0].webContents
    emit.mockClear()
    hostDestroyed = true
    expect(() => wc.emit('blur')).not.toThrow()
    expect(emit).not.toHaveBeenCalled()
  })
  it('tells the renderer when the switch modifier is released in the preview', () => {
    manager.ensure('one')
    const wc = views[0].webContents
    emit.mockClear()
    const up = { type: 'keyUp', key: 'Control', control: false, meta: false, alt: false }
    wc.emit('before-input-event', {}, { ...up, key: 'Tab' })
    expect(emit).not.toHaveBeenCalled()
    wc.emit('before-input-event', {}, { ...up, control: true })
    expect(emit).not.toHaveBeenCalled()
    wc.emit('before-input-event', {}, up)
    expect(emit).toHaveBeenCalledExactlyOnceWith({ type: 'session-switch-end' })
  })
  it('forwards Escape from the focused preview and removes its listener on close', () => {
    manager.ensure('one')
    const wc = views[0].webContents
    emit.mockClear()
    wc.emit('before-input-event', {}, { type: 'keyDown', key: 'Escape' })
    expect(emit).toHaveBeenCalledExactlyOnceWith({ type: 'preview-escape', sessionId: 'one' })
    wc.emit('before-input-event', {}, { type: 'keyUp', key: 'Escape' })
    wc.emit('before-input-event', {}, { type: 'keyDown', key: 'Enter' })
    expect(emit).toHaveBeenCalledTimes(1)
    manager.close('one')
    expect(wc.listenerCount('before-input-event')).toBe(0)
  })
  it('forgets deleted sessions including detached windows, popups and closed entries', () => {
    store.onChange((state) => manager.reconcile(previewSessionIds(state)))
    manager.detach('one')
    manager.open('two')
    manager.close('two')
    manager.open('three')
    const wc = views[0].webContents
    const popup = Object.assign(new EventEmitter(), {
      webContents: fakeView().webContents,
      destroy: vi.fn(function () {
        popup.emit('closed')
      })
    })
    wc.emit('did-create-window', popup)
    store.update((state) => {
      state.sessions = state.sessions.filter((session) => session.id === 'three')
    })
    expect(wc.close).toHaveBeenCalledOnce()
    expect(windows[0].destroy).toHaveBeenCalledOnce()
    expect(popup.destroy).toHaveBeenCalledOnce()
    expect(wc.eventNames()).toEqual([])
    expect(popup.webContents.eventNames()).toEqual([])
    expect(manager.get('one')).toBeNull()
    expect(manager.get('two')).toBeNull()
    expect(manager.get('three')?.open).toBe(true)
    manager.forget('one')
    expect(wc.close).toHaveBeenCalledOnce()
  })
  it('shares partitions within a space and isolates different spaces; creates once', () => {
    expect(manager.ensure('one')).toBe(manager.ensure('one'))
    manager.ensure('two')
    manager.ensure('sibling')
    manager.ensure('three')
    expect(partitions).toEqual([
      'persist:space-a',
      'persist:space-b',
      'persist:space-a',
      'persist:space-a'
    ])
    expect(views[0].webContents.loadURL).toHaveBeenCalledWith('https://example.com')
    expect(views[1].webContents.loadURL).toHaveBeenCalledWith('about:blank')
  })
  it('navigates a task without a view with a single load to the target URL', () => {
    manager.navigate('two', 'localhost:3000')
    expect(views[0].webContents.loadURL).toHaveBeenCalledExactlyOnceWith('http://localhost:3000')
  })
  it('persists navigation without credentials, query or fragment while retaining the live URL', async () => {
    manager.ensure('one')
    views[0].webContents.emit('did-navigate', {}, 'http://localhost:3000')
    expect(manager.get('one')?.url).toBe('http://localhost:3000')
    views[0].webContents.emit(
      'did-navigate-in-page',
      {},
      'http://user:password@localhost:3000/app?code=callback#access_token=x',
      true
    )
    expect(manager.get('one')?.url).toBe(
      'http://user:password@localhost:3000/app?code=callback#access_token=x'
    )
    await store.flush()
    expect(new StateStore(join(dir, 'state.json')).get().sessions[0].preview?.url).toBe(
      'http://localhost:3000/app'
    )
    views[0].webContents.emit('did-navigate', {}, 'about:blank')
    expect(manager.get('one')?.url).toBe('about:blank')
    await store.flush()
    expect(new StateStore(join(dir, 'state.json')).get().sessions[0].preview?.url).toBe(
      'about:blank'
    )
  })
  it('refuses unsafe typed navigation before creating a view', () => {
    expect(() => manager.navigate('one', 'file:///etc/passwd')).toThrow('Only http')
    expect(views).toHaveLength(0)
  })
  it('guards navigation, restricts popups and denies nested popups', () => {
    manager.ensure('one')
    const wc = views[0].webContents
    const preventDefault = vi.fn()
    wc.emit('will-navigate', { preventDefault }, 'file:///etc/passwd')
    expect(preventDefault).toHaveBeenCalled()
    const policy = wc.setWindowOpenHandler.mock.calls[0][0]
    expect(policy({ url: 'javascript:alert(1)' })).toEqual({ action: 'deny' })
    expect(policy({ url: 'file:///etc/passwd' })).toEqual({ action: 'deny' })
    const allowed = policy({ url: 'https://example.com' })
    expect(allowed.action).toBe('allow')
    expect(allowed.overrideBrowserWindowOptions.webPreferences).toEqual({
      partition: 'persist:space-a',
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      devTools: false
    })
    const child = Object.assign(new EventEmitter(), {
      webContents: fakeView().webContents,
      destroy: vi.fn()
    })
    wc.emit('did-create-window', child)
    expect(
      child.webContents.setWindowOpenHandler.mock.calls[0][0]({ url: 'https://example.com' })
    ).toEqual({ action: 'deny' })
  })
  it('closes and recreates a view; scales bounds and hides without changing bounds', () => {
    manager.open('one')
    manager.setBounds('one', { x: 100, y: 0, width: 400, height: 300 })
    expect(views[0].setBounds).toHaveBeenLastCalledWith({ x: 125, y: 0, width: 500, height: 375 })
    manager.setBounds('one', null)
    expect(views[0].setVisible).toHaveBeenLastCalledWith(false)
    manager.close('one')
    expect(views[0].webContents.close).toHaveBeenCalled()
    expect(emit).toHaveBeenLastCalledWith({
      type: 'preview',
      preview: expect.objectContaining({ open: false, url: null })
    })
    manager.ensure('one')
    expect(views).toHaveLength(2)
  })
  it('prepares each session once and grants only the two allowed permissions', () => {
    manager.ensure('one')
    manager.ensure('three')
    const session = sessions.get('persist:space-a')
    expect(session?.setUserAgent).toHaveBeenCalledExactlyOnceWith('Chrome/142')
    const check = session?.setPermissionCheckHandler.mock.calls[0][0]
    const request = session?.setPermissionRequestHandler.mock.calls[0][0]
    for (const permission of [
      'clipboard-sanitized-write',
      'fullscreen',
      'camera',
      'microphone',
      'geolocation',
      'notifications'
    ]) {
      const allowed = ['clipboard-sanitized-write', 'fullscreen'].includes(permission)
      expect(check(null, permission)).toBe(allowed)
      const callback = vi.fn()
      request(null, permission, callback)
      expect(callback).toHaveBeenCalledWith(allowed)
    }
  })
  it('docks when the separate window closes without closing the page', () => {
    const wc = manager.ensure('one')
    manager.detach('one')
    windows[0].close()
    expect(manager.get('one')?.placement).toBe('panel')
    expect(manager.ensure('one')).toBe(wc)
    expect(views[0].webContents.close).not.toHaveBeenCalled()
  })
  it('does not recreate a closed view when its driver releases', () => {
    manager.setDriver('one', true)
    manager.close('one')
    manager.setDriver('one', false)
    expect(manager.get('one')?.open).toBe(false)
    expect(views).toHaveLength(1)
    expect(views[0].webContents.listenerCount('did-navigate')).toBe(0)
  })
  it('emits title, loading and load failures without leaking the underlying error', async () => {
    manager.ensure('one')
    const wc = views[0].webContents
    wc.emit('page-title-updated', {}, 'Page title')
    wc.emit('did-start-loading')
    expect(manager.get('one')).toMatchObject({ title: 'Page title', loading: true })
    wc.emit('did-stop-loading')
    expect(manager.get('one')?.loading).toBe(false)
    wc.loadURL.mockRejectedValueOnce(new Error('private URL details'))
    manager.navigate('one', 'https://example.com')
    await Promise.resolve()
    expect(manager.get('one')).toMatchObject({
      error: 'The preview page could not load',
      loading: false
    })
  })
  it('detaches and docks the same contents, and publishes driver state copies', () => {
    const wc = manager.ensure('one')
    expect(manager.detach('one').placement).toBe('window')
    expect(manager.dock('one').placement).toBe('panel')
    expect(manager.ensure('one')).toBe(wc)
    manager.setDriver('one', true)
    const state = manager.get('one')
    if (state) state.driven = false
    expect(manager.get('one')?.driven).toBe(true)
  })
})

describe('capturePreviewImage', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())
  it('retries a failed capture and an empty frame then returns the first image', async () => {
    const image = { isEmpty: () => false } as NativeImage
    const capturePage = vi
      .fn()
      .mockRejectedValueOnce(new Error('capture failed'))
      .mockResolvedValueOnce({ isEmpty: () => true })
      .mockResolvedValueOnce(image)
    const result = capturePreviewImage(
      { capturePage },
      { deadlineMs: 500, attemptMs: 100, retryMs: 10 }
    )
    await vi.advanceTimersByTimeAsync(120)
    expect(await result).toBe(image)
    expect(vi.getTimerCount()).toBe(0)
  })
  it('shares one native capture across callers after repeated attempt timeouts', async () => {
    const pending = Promise.withResolvers<NativeImage>()
    const wc = {
      capturePage: vi.fn(() => pending.promise)
    }
    const first = capturePreviewImage(wc, { attemptMs: 100, retryMs: 10 })
    const second = capturePreviewImage(wc, { attemptMs: 100, retryMs: 10 })
    await vi.advanceTimersByTimeAsync(99)
    expect(wc.capturePage).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(231)
    expect(wc.capturePage).toHaveBeenCalledTimes(1)
    const later = capturePreviewImage(wc, { attemptMs: 100, retryMs: 10 })
    await vi.advanceTimersByTimeAsync(0)
    expect(wc.capturePage).toHaveBeenCalledTimes(1)
    const image = { isEmpty: () => false } as NativeImage
    pending.resolve(image)
    expect(await first).toBe(image)
    expect(await second).toBe(image)
    expect(await later).toBe(image)
    expect(vi.getTimerCount()).toBe(0)
  })
  it.each(['empty', 'failed'] as const)(
    'keeps a timed-out native capture until it settles (%s)',
    async (outcome) => {
      const pending = Promise.withResolvers<NativeImage>()
      const retry = Promise.withResolvers<NativeImage>()
      const image = { isEmpty: () => false } as NativeImage
      const wc = {
        capturePage: vi.fn().mockReturnValueOnce(pending.promise).mockReturnValue(retry.promise)
      }
      const first = capturePreviewImage(wc, {
        deadlineMs: 250,
        attemptMs: 100,
        retryMs: 10
      })
      const check = expect(first).rejects.toThrow(
        'Preview screenshot failed: the page produced no frame'
      )
      const second = capturePreviewImage(wc, {
        deadlineMs: 500,
        attemptMs: 100,
        retryMs: 10
      })
      await vi.advanceTimersByTimeAsync(250)
      await check
      expect(wc.capturePage).toHaveBeenCalledTimes(1)
      const later = capturePreviewImage(wc, { attemptMs: 100, retryMs: 10 })
      await vi.advanceTimersByTimeAsync(100)
      expect(wc.capturePage).toHaveBeenCalledTimes(1)
      if (outcome === 'empty') pending.resolve({ isEmpty: () => true } as NativeImage)
      else pending.reject(new Error('capture failed'))
      await vi.advanceTimersByTimeAsync(20)
      expect(wc.capturePage).toHaveBeenCalledTimes(2)
      retry.resolve(image)
      expect(await second).toBe(image)
      expect(await later).toBe(image)
      expect(wc.capturePage).toHaveBeenCalledTimes(2)
      expect(vi.getTimerCount()).toBe(0)
    }
  )
  it('cancels one pending capture caller without cancelling another', async () => {
    const controller = new AbortController()
    const pending = Promise.withResolvers<NativeImage>()
    const wc = { capturePage: vi.fn(() => pending.promise) }
    const first = capturePreviewImage(wc, { signal: controller.signal })
    const second = capturePreviewImage(wc)
    const check = expect(first).rejects.toThrow('preview closed')
    await vi.advanceTimersByTimeAsync(0)
    controller.abort()
    await check
    const image = { isEmpty: () => false } as NativeImage
    pending.resolve(image)
    expect(await second).toBe(image)
    expect(wc.capturePage).toHaveBeenCalledTimes(1)
    expect(vi.getTimerCount()).toBe(0)
  })
  it('cancels capture waits and retries', async () => {
    const controller = new AbortController()
    const wc = { capturePage: vi.fn(async () => ({ isEmpty: () => true }) as NativeImage) }
    const cancelled = capturePreviewImage(wc, { signal: controller.signal })
    const check = expect(cancelled).rejects.toThrow('preview closed')
    await vi.advanceTimersByTimeAsync(0)
    controller.abort()
    await check
    const calls = wc.capturePage.mock.calls.length
    await vi.advanceTimersByTimeAsync(1000)
    expect(wc.capturePage).toHaveBeenCalledTimes(calls)
    expect(vi.getTimerCount()).toBe(0)
  })
  it('rejects at the deadline even with an unresolved capture', async () => {
    const wc = { capturePage: vi.fn<() => Promise<NativeImage>>(() => new Promise(() => {})) }
    const result = capturePreviewImage(wc, { deadlineMs: 250, attemptMs: 100, retryMs: 10 })
    const check = expect(result).rejects.toThrow(
      'Preview screenshot failed: the page produced no frame'
    )
    await vi.advanceTimersByTimeAsync(250)
    await check
    expect(vi.getTimerCount()).toBe(0)
    const later = capturePreviewImage(wc, { deadlineMs: 250, attemptMs: 100, retryMs: 10 })
    const laterCheck = expect(later).rejects.toThrow(
      'Preview screenshot failed: the page produced no frame'
    )
    await vi.advanceTimersByTimeAsync(250)
    await laterCheck
    expect(wc.capturePage).toHaveBeenCalledTimes(1)
    expect(vi.getTimerCount()).toBe(0)
  })
})
