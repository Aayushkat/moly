export type WriteKind = 'shared' | 'exclusive'

interface WriteRequest {
  holderId: string
  kind: WriteKind
  held: boolean
}

// Who may write to a task's worktree. Requests are served in arrival order: consecutive shared
// requests together, an exclusive one alone. Nothing jumps a waiting request, so an exclusive
// request is never starved by a stream of shared ones.
export class TaskWrites {
  private readonly queues = new Map<string, WriteRequest[]>()

  // othersBusy: some session of the task works without holding (an autonomous wake), which an
  // exclusive request waits out.
  request(
    taskId: string,
    holderId: string,
    kind: WriteKind,
    othersBusy: boolean
  ): 'held' | 'waiting' {
    const queue = this.queues.get(taskId) ?? []
    this.queues.set(taskId, queue)
    let entry = queue.find((request) => request.holderId === holderId)
    if (entry?.held) return 'held'
    if (!entry) {
      entry = { holderId, kind, held: false }
      queue.push(entry)
    }
    const ahead = queue.slice(0, queue.indexOf(entry))
    entry.held =
      kind === 'shared'
        ? ahead.every((request) => request.kind === 'shared')
        : ahead.length === 0 && !othersBusy
    return entry.held ? 'held' : 'waiting'
  }

  release(taskId: string, holderId: string): void {
    const queue = this.queues.get(taskId)?.filter((request) => request.holderId !== holderId)
    if (queue?.length) this.queues.set(taskId, queue)
    else this.queues.delete(taskId)
  }

  exclusiveHolder(taskId: string): string | null {
    const head = this.queues.get(taskId)?.[0]
    return head?.held && head.kind === 'exclusive' ? head.holderId : null
  }

  // Holding and waiting ids, in the order they are served.
  holders(taskId: string): string[] {
    return (this.queues.get(taskId) ?? []).map((request) => request.holderId)
  }
}
