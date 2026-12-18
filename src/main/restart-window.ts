import { BrowserWindow, nativeTheme } from 'electron'
import { restartAction, restartBody, restartDocument, restartTitle } from './restart-page'
import type { RestartProgress } from './soft-restart'
import { hideTestWindow, present } from './presence'
import { platform } from './platform'
import { hideMenuBar } from './window-chrome'

export interface RestartWindow {
  update: (progress: RestartProgress) => void
  focus: () => void
  close: () => void
}

export function openRestartWindow(
  parent: BrowserWindow,
  hidden: boolean,
  initial: RestartProgress,
  actions: { restartNow: () => void; cancel: () => void },
  report: (error: unknown) => void
): RestartWindow {
  const window = new BrowserWindow({
    parent,
    width: 420,
    height: 300,
    show: false,
    title: restartTitle(initial.quit),
    resizable: false,
    minimizable: false,
    maximizable: false,
    closable: false,
    fullscreenable: false,
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false }
  })
  if (hidden) hideTestWindow(window, platform)
  hideMenuBar(window, platform)
  let closing = false
  window.once('ready-to-show', () => {
    if (!closing) present(window, hidden, platform)
  })
  let progress = initial
  let loaded = false
  const reportRender = (error: unknown): void => {
    if (
      closing &&
      error instanceof Error &&
      error.message === 'Render frame was disposed before the request completed'
    )
      return
    report(error)
  }
  const render = (): void => {
    if (closing || !loaded || window.isDestroyed()) return
    window.webContents
      .executeJavaScript(
        `document.body.innerHTML = ${JSON.stringify(restartBody(progress, Date.now()))}`
      )
      .catch(reportRender)
  }
  const tick = setInterval(render, 1000)
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  window.webContents.on('will-navigate', (event, url) => {
    event.preventDefault()
    const action = restartAction(url)
    if (!closing && action) actions[action]()
  })
  window.webContents.once('did-finish-load', () => {
    loaded = true
    render()
  })
  const stop = (): void => {
    closing = true
    clearInterval(tick)
  }
  window.once('close', stop)
  window.once('closed', stop)
  window
    .loadURL(
      `data:text/html;charset=utf-8,${encodeURIComponent(restartDocument(nativeTheme.shouldUseDarkColors, restartTitle(initial.quit), platform))}`
    )
    .catch((error: unknown) => {
      if (!closing) report(error)
    })
  return {
    update: (next) => {
      if (next.quit !== progress.quit && !window.isDestroyed())
        window.setTitle(restartTitle(next.quit))
      progress = next
      render()
    },
    focus: () => window.focus(),
    close: () => {
      stop()
      if (!window.isDestroyed()) window.destroy()
    }
  }
}
