import { afterEach, expect, it, vi } from 'vitest'
import { BrowserWindow } from 'electron'
import { openRestartWindow } from '../../src/main/restart-window'
import { t } from '../../src/renderer/src/strings/t'

const system = vi.hoisted(() => ({ platform: 'mac' as 'mac' | 'windows' }))
vi.mock('../../src/main/platform', () => ({
  get platform() {
    return system.platform
  }
}))

vi.mock('electron', async () => {
  const { EventEmitter } = await import('node:events')
  return {
    nativeTheme: { shouldUseDarkColors: false },
    BrowserWindow: class extends EventEmitter {
      webContents = Object.assign(new EventEmitter(), {
        executeJavaScript: vi.fn(async () => {}),
        setWindowOpenHandler: vi.fn()
      })
      isDestroyed = (): boolean => false
      setTitle = vi.fn()
      setOpacity = vi.fn()
      setIgnoreMouseEvents = vi.fn()
      setSkipTaskbar = vi.fn()
      setMenuBarVisibility = vi.fn()
      loadURL(): Promise<void> {
        return Promise.resolve()
      }
      destroy = (): void => {
        this.emit('closed')
      }
    }
  }
})

afterEach(() => {
  system.platform = 'mac'
  vi.useRealTimers()
  vi.restoreAllMocks()
})

function restartWindow(context: unknown): BrowserWindow {
  if (!(context instanceof BrowserWindow)) throw new Error('Expected a restart window')
  return context
}

it.each(['explicit', 'close', 'closed'] as const)(
  'closing (%s) during an unfinished render neither reports cancellation nor sends another render',
  async (kind) => {
    vi.useFakeTimers()
    const parent = new BrowserWindow()
    const onceSpy = vi.spyOn(BrowserWindow.prototype, 'once')
    const report = vi.fn()
    const restart = openRestartWindow(
      parent,
      false,
      { steps: [], turns: null, quit: false },
      { restartNow: vi.fn(), cancel: vi.fn() },
      report
    )
    const window = restartWindow(onceSpy.mock.contexts[0])
    const pending = Promise.withResolvers<void>()
    const execute = vi.mocked(window.webContents.executeJavaScript)
    execute.mockReturnValueOnce(pending.promise)
    const progress = { steps: [], turns: null, quit: false }
    restart.update(progress)
    window.webContents.emit('did-finish-load')
    expect(execute).toHaveBeenCalledOnce()
    if (kind === 'explicit') restart.close()
    else window.emit(kind)
    restart.update(progress)
    pending.reject(new Error('Render frame was disposed before the request completed'))
    await vi.advanceTimersByTimeAsync(2000)
    expect(report).not.toHaveBeenCalled()
    expect(execute).toHaveBeenCalledOnce()
    expect(vi.getTimerCount()).toBe(0)
  }
)

it.each([false, true])(
  'reports unrelated render failures even if closing is %s',
  async (closing) => {
    vi.useFakeTimers()
    const onceSpy = vi.spyOn(BrowserWindow.prototype, 'once')
    const report = vi.fn()
    const restart = openRestartWindow(
      new BrowserWindow(),
      false,
      { steps: [], turns: null, quit: false },
      { restartNow: vi.fn(), cancel: vi.fn() },
      report
    )
    const window = restartWindow(onceSpy.mock.contexts[0])
    const pending = Promise.withResolvers<void>()
    vi.mocked(window.webContents.executeJavaScript).mockReturnValueOnce(pending.promise)
    restart.update({ steps: [], turns: null, quit: false })
    window.webContents.emit('did-finish-load')
    if (closing) restart.close()
    const error = new Error('script failed')
    pending.reject(error)
    await vi.advanceTimersByTimeAsync(0)
    expect(report).toHaveBeenCalledWith(error)
    restart.close()
  }
)

it.each(['open', 'explicit', 'close', 'closed'] as const)(
  'reports load failures only while the window is open (%s)',
  async (kind) => {
    vi.useFakeTimers()
    const pending = Promise.withResolvers<void>()
    vi.spyOn(BrowserWindow.prototype, 'loadURL').mockReturnValueOnce(pending.promise)
    const onceSpy = vi.spyOn(BrowserWindow.prototype, 'once')
    const report = vi.fn()
    const restart = openRestartWindow(
      new BrowserWindow(),
      false,
      { steps: [], turns: null, quit: false },
      { restartNow: vi.fn(), cancel: vi.fn() },
      report
    )
    const window = restartWindow(onceSpy.mock.contexts[0])
    if (kind === 'explicit') restart.close()
    else if (kind !== 'open') window.emit(kind)
    const error = new Error("ERR_FAILED (-2) loading 'data:...'")
    pending.reject(error)
    await vi.advanceTimersByTimeAsync(0)
    if (kind === 'open') expect(report).toHaveBeenCalledWith(error)
    else expect(report).not.toHaveBeenCalled()
    restart.close()
  }
)

it('renames the window when a restart turns into a quit', () => {
  const onceSpy = vi.spyOn(BrowserWindow.prototype, 'once')
  const progress = { steps: [], turns: null, quit: false }
  const restart = openRestartWindow(
    new BrowserWindow(),
    false,
    progress,
    { restartNow: vi.fn(), cancel: vi.fn() },
    vi.fn()
  )
  const window = restartWindow(onceSpy.mock.contexts[0])
  restart.update(progress)
  expect(window.setTitle).not.toHaveBeenCalled()
  restart.update({ ...progress, quit: true })
  expect(window.setTitle).toHaveBeenCalledWith(t('restart.quitTitle'))
  restart.close()
})

it.each(['mac', 'windows'] as const)('a hidden restart window on %s draws nothing', (platform) => {
  system.platform = platform
  const onceSpy = vi.spyOn(BrowserWindow.prototype, 'once')
  const restart = openRestartWindow(
    new BrowserWindow(),
    true,
    { steps: [], turns: null, quit: false },
    { restartNow: vi.fn(), cancel: vi.fn() },
    vi.fn()
  )
  const window = restartWindow(onceSpy.mock.contexts[0])
  expect(window.setOpacity).toHaveBeenCalledWith(0)
  expect(window.setIgnoreMouseEvents).toHaveBeenCalledWith(true)
  expect(window.setSkipTaskbar).toHaveBeenCalledTimes(platform === 'windows' ? 1 : 0)
  expect(window.setMenuBarVisibility).toHaveBeenCalledTimes(platform === 'windows' ? 1 : 0)
  restart.close()
})
