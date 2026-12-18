import type { WebContents } from 'electron'
import { tEnglish } from '../../../renderer/src/strings/t'

const leases = new WeakSet<WebContents>()

export class CdpBusyError extends Error {
  constructor() {
    super(tEnglish('preview.cdp.busy'))
    this.name = 'CdpBusyError'
  }
}

export function acquireElectronDebugger(wc: WebContents): { release(): void } {
  if (leases.has(wc)) throw new CdpBusyError()
  if (wc.debugger.isAttached()) throw new Error(tEnglish('preview.cdp.devtoolsOpen'))
  try {
    wc.debugger.attach('1.3')
  } catch {
    throw new Error(tEnglish('preview.cdp.devtoolsOpen'))
  }
  leases.add(wc)
  let released = false
  return {
    release() {
      if (released) return
      released = true
      leases.delete(wc)
      if (!wc.isDestroyed() && wc.debugger.isAttached()) wc.debugger.detach()
    }
  }
}
