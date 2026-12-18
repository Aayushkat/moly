import type { Platform } from '../shared/platform'

interface Emits<Event extends string, Listener> {
  on(event: Event, listener: Listener): unknown
  removeListener(event: Event, listener: Listener): unknown
}

// macOS reports sign-out, restart and shutdown through powerMonitor. Windows asks each window first
// with query-session-end and waits for Moly only while work runs; the stop that follows is bounded.
// The stop starts on the request: session-end comes too late to start one. So a sign-out the user
// cancels, or another app vetoes, still quits Moly once its work has stopped.
export function onSystemShutdown(
  platform: Platform,
  deps: {
    powerMonitor: Emits<'shutdown', () => void>
    window: Emits<'query-session-end', (event: Electron.WindowSessionEndEvent) => void>
    workRunning: () => boolean
  },
  handler: () => void
): () => void {
  if (platform === 'mac') {
    deps.powerMonitor.on('shutdown', handler)
    return () => deps.powerMonitor.removeListener('shutdown', handler)
  }
  const query = (event: Electron.WindowSessionEndEvent): void => {
    if (deps.workRunning()) event.preventDefault()
    handler()
  }
  deps.window.on('query-session-end', query)
  return () => deps.window.removeListener('query-session-end', query)
}
