import type { BrowserWindow } from 'electron'
import type { Platform } from '../shared/platform'

export const testCopyCrashLine = 'Test copy exits after an uncaught exception'
// Followed by the message as JSON, so a message of several lines stays on one log line.
export const testCopyReportLine = 'Test copy reports'
export const processExitLine = 'Process exits with code'

export function testHidden(env: NodeJS.ProcessEnv): boolean {
  return env['MOLY_TEST_HIDDEN'] === '1'
}

// On Windows show() alone neither raises a minimised window nor brings it in front of another app.
export function present(
  window: Pick<BrowserWindow, 'show' | 'showInactive' | 'isMinimized' | 'restore' | 'focus'>,
  hidden: boolean,
  platform: Platform
): void {
  if (hidden) window.showInactive()
  else if (platform === 'mac') window.show()
  else {
    if (window.isMinimized()) window.restore()
    window.show()
    window.focus()
  }
}

// The hidden test copy draws nothing, takes no clicks and, on Windows, keeps off the taskbar; macOS
// hides its Dock icon instead.
export function hideTestWindow(
  window: Pick<BrowserWindow, 'setOpacity' | 'setIgnoreMouseEvents' | 'setSkipTaskbar'>,
  platform: Platform
): void {
  window.setOpacity(0)
  window.setIgnoreMouseEvents(true)
  if (platform === 'windows') window.setSkipTaskbar(true)
}

// Windows toasts need the id the installer stamps on the Start-menu shortcut, package.json's
// build.appId; a development run is identified by its executable.
export function appUserModelId(
  platform: Platform,
  packaged: boolean,
  execPath: string
): string | null {
  if (platform === 'mac') return null
  return packaged ? 'dev.molylab.app' : execPath
}
