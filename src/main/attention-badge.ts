import type { BrowserWindow, NativeImage } from 'electron'
import type { Platform } from '../shared/platform'
import { trayTooltip } from './tray'

// Windows marks the taskbar button with a ringed disc, read by its shape on any taskbar colour; the
// count is in the overlay's accessible description and the tray tooltip.
export function attentionBadge(
  platform: Platform,
  deps: {
    dock: { setBadge: (text: string) => void } | undefined
    window: Pick<BrowserWindow, 'setOverlayIcon' | 'isDestroyed'>
    dot: () => NativeImage
    tray: () => { setWaiting: (count: number) => void } | null
  }
): (count: number) => void {
  if (platform === 'mac') return (count) => deps.dock?.setBadge(count ? String(count) : '')
  const dot = deps.dot()
  return (count) => {
    if (!deps.window.isDestroyed())
      deps.window.setOverlayIcon(count ? dot : null, count ? trayTooltip(count) : '')
    deps.tray()?.setWaiting(count)
  }
}
