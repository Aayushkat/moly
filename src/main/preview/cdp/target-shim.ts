import { isRecord } from '../../../shared/record'
import { tEnglish } from '../../../renderer/src/strings/t'
export type CdpScope = 'browser' | 'tab' | 'page' | 'child'

// Puppeteer builds a page only for a page target attached under a tab target.
export const TAB_SESSION = 'moly-tab'
export const PAGE_SESSION = 'moly-page'

export function tabTargetId(targetId: string): string {
  return `tab-${targetId}`
}

export interface CdpEvent {
  method: string
  params: Record<string, unknown>
  sessionId?: string
}

export class CdpTargetShim {
  private readonly children = new Map<string, string | undefined>()
  private readonly attached = new Set<string>()

  constructor(
    private readonly target: { targetId: string; browserContextId?: string },
    private readonly host: {
      page(): { url: string; title: string }
      forward(method: string, params: Record<string, unknown>): Promise<unknown>
    },
    private readonly emit: (event: CdpEvent) => void,
    attached: readonly string[] = []
  ) {
    for (const sessionId of attached) this.attached.add(sessionId)
  }

  sessions(): { attached: string[]; children: string[] } {
    return { attached: [...this.attached], children: [...this.children.keys()] }
  }

  scopeOf(sessionId: string | undefined): CdpScope | null {
    if (sessionId === undefined) return 'browser'
    if (sessionId === TAB_SESSION) return 'tab'
    if (sessionId === PAGE_SESSION) return 'page'
    return this.children.has(sessionId) ? 'child' : null
  }

  async handle(
    method: string,
    params: Record<string, unknown>,
    scope: 'browser' | 'tab'
  ): Promise<unknown> {
    if (scope === 'tab') {
      if (method === 'Target.setAutoAttach' && params.autoAttach === true)
        this.attach(PAGE_SESSION, false, TAB_SESSION)
      return {}
    }
    switch (method) {
      case 'Target.getBrowserContexts':
        return { browserContextIds: [] }
      case 'Target.getTargets':
        return { targetInfos: [this.info(false)] }
      case 'Target.getTargetInfo':
        return { targetInfo: this.info(params.targetId === tabTargetId(this.target.targetId)) }
      case 'Target.setDiscoverTargets':
        if (params.discover === true)
          for (const tab of [true, false])
            this.emit({ method: 'Target.targetCreated', params: { targetInfo: this.info(tab) } })
        return {}
      case 'Target.setAutoAttach': {
        if (params.autoAttach !== true) return {}
        const filter = Array.isArray(params.filter)
          ? params.filter.filter(isRecord)
          : [{ type: 'browser', exclude: true }, { type: 'tab', exclude: true }, {}]
        const includes = (type: string): boolean => {
          const entry = filter.find((entry) => entry.type === undefined || entry.type === type)
          return entry !== undefined && entry.exclude !== true
        }
        if (includes('tab')) this.attach(TAB_SESSION, true)
        else if (includes('page')) this.attach(PAGE_SESSION, false)
        return {}
      }
      case 'Target.attachToTarget':
        if (params.targetId !== this.target.targetId)
          throw new Error(tEnglish('preview.cdp.onlyPreview'))
        return this.host.forward(method, { targetId: this.target.targetId, flatten: true })
      case 'Target.detachFromTarget':
        return typeof params.sessionId === 'string' && this.children.has(params.sessionId)
          ? this.host.forward(method, { sessionId: params.sessionId })
          : {}
      default:
        throw new Error(tEnglish('preview.cdp.unavailable', { method }))
    }
  }

  fromDebugger(method: string, params: Record<string, unknown>, sessionId?: string): void {
    if (sessionId && !this.children.has(sessionId)) return
    const child = params.sessionId
    if (typeof child === 'string' && child !== PAGE_SESSION && child !== TAB_SESSION) {
      if (method === 'Target.attachedToTarget') this.children.set(child, sessionId)
      if (method === 'Target.detachedFromTarget') this.removeChild(child)
    }
    this.emit({ method, params, sessionId: sessionId || PAGE_SESSION })
  }

  private removeChild(id: string): void {
    if (!this.children.delete(id)) return
    for (const [child, parent] of this.children) if (parent === id) this.removeChild(child)
  }

  private attach(sessionId: string, tab: boolean, parent?: string): void {
    if (this.attached.has(sessionId)) return
    this.attached.add(sessionId)
    this.emit({
      method: 'Target.attachedToTarget',
      params: { sessionId, targetInfo: this.info(tab), waitingForDebugger: false },
      sessionId: parent
    })
  }

  private info(tab: boolean): Record<string, unknown> {
    const page = this.host.page()
    return {
      targetId: tab ? tabTargetId(this.target.targetId) : this.target.targetId,
      type: tab ? 'tab' : 'page',
      url: page.url || 'about:blank',
      title: page.title,
      attached: true,
      canAccessOpener: false,
      browserContextId: this.target.browserContextId
    }
  }
}
