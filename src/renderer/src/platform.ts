import type { Platform } from '../../shared/platform'

/** The platform this window draws for. Read at call time, so tests can stub `window.moly`. */
export function currentPlatform(): Platform {
  return window.moly.platform
}

/** Sets `<html data-platform>` so CSS can branch on `:root[data-platform='windows']`. */
export function markPlatform(root: HTMLElement = document.documentElement): void {
  root.dataset.platform = currentPlatform()
}
