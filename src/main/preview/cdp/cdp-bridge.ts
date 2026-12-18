import type { NativeImage, WebContents } from 'electron'
import { isRecord } from '../../../shared/record'
import { messageOf } from '../../../shared/errors'
import { tEnglish } from '../../../renderer/src/strings/t'
import { acquireElectronDebugger } from './debugger-lease'
import { decideCommand } from './command-policy'
import { CdpTargetShim, PAGE_SESSION, type CdpScope } from './target-shim'

// What a driver still believes about the page after its debugger was detached: the sessions it
// was given and the domains it enabled. The next attach restores both so the driver never has to
// reconnect.
export interface CdpContinuation {
  attached: readonly string[]
  children: readonly string[]
  replay: ReadonlyMap<string, Record<string, unknown>>
}
export interface CdpSession {
  send(raw: string): Promise<void>
  park(): CdpContinuation
  detach(): void
}
export interface CdpBridgeHooks {
  capture(signal: AbortSignal): Promise<NativeImage>
  uiHasFocus(): boolean
  restoreUiFocus(): void
  onDownloadBlocked(listener: (message: string) => void): () => void
}

interface PendingCall {
  id: number
  sessionId: string | undefined
}
type HookCapture = { format: 'png' } | { format: 'jpeg'; quality: number }

// The debugger's own capture times out while the view is hidden or off-screen.
function hookCapture(
  scope: CdpScope | null,
  method: string,
  params: Record<string, unknown>
): HookCapture | null {
  if (scope !== 'page' || method !== 'Page.captureScreenshot' || params.clip !== undefined)
    return null
  if (params.format === undefined || params.format === 'png') return { format: 'png' }
  if (params.format === 'jpeg')
    return { format: 'jpeg', quality: typeof params.quality === 'number' ? params.quality : 90 }
  return null
}

function isReplayed(method: string): boolean {
  return (
    method.endsWith('.enable') ||
    method === 'Page.setLifecycleEventsEnabled' ||
    method === 'Target.setAutoAttach'
  )
}

export function attachCdp(
  wc: WebContents,
  onMessage: (payload: string) => void,
  onDetach: (reason: string) => void,
  hooks: CdpBridgeHooks,
  previous?: CdpContinuation
): CdpSession {
  const lease = acquireElectronDebugger(wc)
  const electronDebugger = wc.debugger
  const lifetime = new AbortController()
  let closed = false
  let shim: CdpTargetShim | undefined
  const replay = new Map(previous?.replay)
  const emit = (payload: unknown): void => {
    if (!closed) onMessage(JSON.stringify(payload))
  }
  const finish = (reason?: string): void => {
    if (closed) return
    closed = true
    lifetime.abort()
    stopDownloads()
    electronDebugger.removeListener('message', onDebuggerMessage)
    electronDebugger.removeListener('detach', onDebuggerDetach)
    wc.removeListener('destroyed', onDestroyed)
    try {
      lease.release()
    } finally {
      if (reason !== undefined) onDetach(reason)
    }
  }
  const onDebuggerMessage = (
    _event: unknown,
    method: string,
    params: unknown,
    sessionId?: string
  ): void => {
    if (isRecord(params)) shim?.fromDebugger(method, params, sessionId)
  }
  const onDebuggerDetach = (_event: unknown, reason: string): void => finish(reason)
  const onDestroyed = (): void => finish(tEnglish('preview.cdp.closed'))
  const stopDownloads = hooks.onDownloadBlocked((text) =>
    emit({
      method: 'Log.entryAdded',
      params: { entry: { source: 'other', level: 'warning', text, timestamp: Date.now() } },
      sessionId: PAGE_SESSION
    })
  )
  electronDebugger.on('message', onDebuggerMessage)
  electronDebugger.on('detach', onDebuggerDetach)
  wc.on('destroyed', onDestroyed)

  const forward = async (
    method: string,
    params: Record<string, unknown>,
    sessionId?: string
  ): Promise<unknown> => {
    const restore =
      method === 'Input.dispatchMouseEvent' && params.type === 'mousePressed' && hooks.uiHasFocus()
    const result: unknown = await electronDebugger.sendCommand(method, params, sessionId)
    if (restore && !closed && !wc.isDestroyed() && wc.isFocused()) hooks.restoreUiFocus()
    return result
  }
  const ready = Promise.resolve()
    .then(async () => {
      if (closed) return undefined
      const reply: unknown = await electronDebugger.sendCommand('Target.getTargetInfo')
      if (closed) return undefined
      const info = isRecord(reply) && isRecord(reply.targetInfo) ? reply.targetInfo : {}
      if (typeof info.targetId !== 'string' || !info.targetId)
        throw new Error(tEnglish('preview.cdp.noTarget'))
      const target = {
        targetId: info.targetId,
        browserContextId:
          typeof info.browserContextId === 'string' ? info.browserContextId : undefined
      }
      shim = new CdpTargetShim(
        target,
        { page: () => ({ url: wc.getURL(), title: wc.getTitle() }), forward },
        emit,
        previous?.attached
      )
      for (const sessionId of previous?.children ?? [])
        emit({
          method: 'Target.detachedFromTarget',
          params: { sessionId },
          sessionId: PAGE_SESSION
        })
      for (const [method, params] of replay) {
        await electronDebugger.sendCommand(method, params)
        if (closed) return undefined
      }
      return { shim, ...target }
    })
    .catch((error) => {
      finish(messageOf(error))
      return undefined
    })

  const pending = new Set<PendingCall>()
  const reply = (call: PendingCall | undefined, body: object): void => {
    if (call && !pending.delete(call)) return
    emit({ ...body, id: call?.id ?? null, sessionId: call?.sessionId })
  }

  async function send(raw: string): Promise<void> {
    let call: PendingCall | undefined
    try {
      if (wc.isDestroyed()) {
        onDestroyed()
        return
      }
      if (closed) return
      const command: unknown = JSON.parse(raw)
      if (
        !isRecord(command) ||
        typeof command.id !== 'number' ||
        typeof command.method !== 'string' ||
        (command.sessionId !== undefined && typeof command.sessionId !== 'string') ||
        (command.params !== undefined && !isRecord(command.params))
      )
        throw new Error(tEnglish('preview.cdp.invalidCommand'))
      call = {
        id: command.id,
        sessionId: typeof command.sessionId === 'string' ? command.sessionId : undefined
      }
      pending.add(call)
      const { sessionId } = call
      const { method } = command
      const params = isRecord(command.params) ? command.params : {}
      const initialized = await ready
      if (closed || !initialized) return
      const scope = initialized.shim.scopeOf(sessionId)
      const decision = decideCommand(method, params, {
        scope,
        targetId: initialized.targetId,
        browserContextId: initialized.browserContextId,
        chromeVersion: process.versions.chrome ?? ''
      })
      let result: unknown
      switch (decision.kind) {
        case 'refuse':
          throw new Error(decision.message)
        case 'answer':
          result = decision.result
          break
        case 'shim':
          result = await initialized.shim.handle(method, params, decision.scope)
          break
        case 'forward': {
          const capture = hookCapture(scope, method, params)
          if (capture) {
            const image = await hooks.capture(lifetime.signal)
            result = {
              data: (capture.format === 'jpeg'
                ? image.toJPEG(capture.quality)
                : image.toPNG()
              ).toString('base64')
            }
          } else result = await forward(method, params, scope === 'child' ? sessionId : undefined)
          if (scope === 'page' && isReplayed(method)) replay.set(method, params)
          break
        }
      }
      reply(call, { result })
    } catch (error) {
      reply(call, { error: { code: -32000, message: messageOf(error) } })
    } finally {
      if (call) pending.delete(call)
    }
  }
  return {
    send,
    park: () => {
      for (const call of [...pending])
        reply(call, { error: { code: -32000, message: tEnglish('preview.cdp.interrupted') } })
      const continuation = {
        ...(shim?.sessions() ?? { attached: previous?.attached ?? [], children: [] }),
        replay: new Map(replay)
      }
      finish()
      return continuation
    },
    detach: () => finish()
  }
}
