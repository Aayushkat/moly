export interface LeaseGrant {
  release(): void
}
interface Holder {
  onPreempt(): void
}

export class PreviewLeases {
  private readonly holders = new Map<string, Holder>()
  constructor(
    private readonly opts: {
      onChange?: (sessionId: string, driven: boolean) => void
    } = {}
  ) {}

  acquire(sessionId: string, onPreempt: () => void): LeaseGrant {
    this.releaseSession(sessionId)
    const holder = { onPreempt }
    this.holders.set(sessionId, holder)
    try {
      this.publish(sessionId)
    } catch (error) {
      this.holders.delete(sessionId)
      throw error
    }
    return {
      release: () => {
        if (this.holders.get(sessionId) !== holder) return
        this.holders.delete(sessionId)
        this.publish(sessionId)
      }
    }
  }

  reconcile(sessionIds: ReadonlySet<string>): void {
    for (const id of this.holders.keys()) if (!sessionIds.has(id)) this.releaseSession(id)
  }

  releaseSession(sessionId: string): void {
    const holder = this.holders.get(sessionId)
    if (!holder) return
    this.holders.delete(sessionId)
    try {
      holder.onPreempt()
    } finally {
      this.publish(sessionId)
    }
  }

  private publish(sessionId: string): void {
    this.opts.onChange?.(sessionId, this.holders.has(sessionId))
  }
}
