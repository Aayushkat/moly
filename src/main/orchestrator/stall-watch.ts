import { messageOf } from '../../shared/errors'
import type { Remedy } from '../../shared/orchestrator/reconcile'
import type { OrchestratorTask } from '../../shared/orchestrator/state'
import {
  checkStalls,
  type QueueStop,
  type TaskWatch,
  type TriedRemedy
} from '../../shared/orchestrator/stalls'
import type { AppState } from '../../shared/types'
import { plural, tEnglish, t } from '../../renderer/src/strings/t'
import type { Orchestrators } from './orchestrators'
import { findTask } from './views'

const STALL_WATCH_EVERY_MS = 20 * 60_000

const listFormat = new Intl.ListFormat('en', { type: 'conjunction' })

export interface StallWatchDeps {
  orchestrators: Pick<Orchestrators, 'all' | 'get' | 'dispatch'>
  autoCeiling: () => number
  state: () => AppState
  // Tasks whose tests run, or which a turn end moves a step forward, now.
  busy: () => ReadonlySet<string>
  // The orchestrator's turn, so a stall is never acted on while a reconcile or a start moves the task.
  inTurn: <T>(work: () => Promise<T>) => Promise<T>
  follow: (projectId: string, taskId: string, remedy: Remedy) => Promise<void>
  carryOn: (projectId: string, task: OrchestratorTask, text: string) => Promise<void>
  slotFreed: (projectId: string) => Promise<void>
  stopBuilder: (task: OrchestratorTask) => Promise<void>
  notify: (title: string, body: string) => void
  report: (message: string) => void
}

// Moves stalled tasks on by fixed rules, with no agent deciding, so a stall is caught even when
// the orchestrator's own conversation is idle.
export class StallWatch {
  private timer: NodeJS.Timeout | null = null
  private round: Promise<void> = Promise.resolve()
  private readonly watches = new Map<string, Map<string, TaskWatch>>()
  // Projects whose author was told the queue stopped; told again only after it moved.
  private readonly queueTold = new Set<string>()

  constructor(private readonly d: StallWatchDeps) {}

  start(): void {
    // A fixed period, unlike the question clock that wakes for the soonest deadline. A round's time
    // is when it fires, so a round that waits for its turn still sees whole periods between tries.
    this.timer ??= setInterval(() => {
      const now = new Date().toISOString()
      this.round = this.round
        .then(() => this.check(now))
        .catch((error: unknown) => this.d.report(messageOf(error)))
    }, STALL_WATCH_EVERY_MS)
  }

  // A project that stops watching forgets what it saw, so turning it On again starts afresh.
  forget(projectId: string): void {
    this.watches.delete(projectId)
    this.queueTold.delete(projectId)
  }

  async dispose(): Promise<void> {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
    await this.round
  }

  private async check(now: string): Promise<void> {
    const projects = this.d.orchestrators.all()
    // A project removed since the last round leaves nothing behind.
    for (const projectId of new Set([...this.watches.keys(), ...this.queueTold]))
      if (!projects.some((project) => project.projectId === projectId)) this.forget(projectId)
    for (const { projectId, settings } of projects) {
      if (!this.timer) return
      if (!settings.watchStalls) continue
      try {
        const freed = await this.d.inTurn(() => this.checkProject(projectId, now))
        if (freed && this.timer) await this.d.slotFreed(projectId)
      } catch (error) {
        this.d.report(messageOf(error))
      }
    }
  }

  // Turned Off or disposed while the round waited for its turn or moved a task: it does no more.
  private watching(projectId: string): boolean {
    return this.timer !== null && this.d.orchestrators.get(projectId).settings.watchStalls
  }

  // Resolves with whether a task was put aside, which frees its place.
  private async checkProject(projectId: string, now: string): Promise<boolean> {
    if (!this.watching(projectId)) return false
    const report = checkStalls({
      state: this.d.orchestrators.get(projectId),
      app: this.d.state(),
      testing: this.d.busy(),
      watches: this.watches.get(projectId) ?? new Map(),
      now,
      autoCeiling: this.d.autoCeiling()
    })
    this.watches.set(projectId, report.watches)
    // One time for all the round writes; the round's own time may be older than the turn it waited for.
    const at = new Date().toISOString()
    let freed = false
    for (const { taskId, action, stoodStillMinutes } of report.actions) {
      if (!this.watching(projectId)) return freed
      const task = findTask(this.d.orchestrators.get(projectId), taskId)
      if (action.kind === 'put-aside') {
        this.d.orchestrators.dispatch(projectId, {
          type: 'task-put-aside',
          taskId,
          reason: action.after,
          at
        })
        this.d.notify(
          t('orchestrator.putAside.label', { title: task.title }),
          t('orchestrator.putAside.body', {
            reason: t(`orchestrator.stall.reason.${action.after}`)
          })
        )
        // A builder held after a quit would otherwise come back to a task that is put aside.
        await this.d.stopBuilder(task)
        freed = true
        continue
      }
      this.d.orchestrators.dispatch(projectId, {
        type: 'task-stall-moved',
        taskId,
        action: action.kind,
        minutes: stoodStillMinutes,
        at
      })
      await this.move(projectId, task, action)
    }
    this.tellQueue(projectId, report.queue, at)
    return freed
  }

  private move(projectId: string, task: OrchestratorTask, action: TriedRemedy): Promise<void> {
    switch (action.kind) {
      case 'remind-remarks':
        return this.d.carryOn(
          projectId,
          task,
          tEnglish('orchestrator.agent.stall.remindRemarks', { item: action.item })
        )
      case 'ask-why':
        return this.d.carryOn(projectId, task, tEnglish('orchestrator.agent.stall.askWhy'))
      default:
        return this.d.follow(projectId, task.id, action.kind)
    }
  }

  private tellQueue(projectId: string, queue: QueueStop | null, at: string): void {
    if (!queue) {
      this.queueTold.delete(projectId)
      return
    }
    if (this.queueTold.has(projectId)) return
    this.queueTold.add(projectId)
    this.d.orchestrators.dispatch(projectId, {
      type: 'queue-stopped',
      ...queue,
      at
    })
    this.d.notify(
      t('orchestrator.queueStopped.title', {
        waiting: plural('orchestrator.queueStopped.waiting', queue.waiting.length),
        stalled: plural('orchestrator.queueStopped.stalled', queue.stalled.length)
      }),
      t('orchestrator.queueStopped.body', {
        stalled: listFormat.format(queue.stalled),
        waiting: listFormat.format(queue.waiting)
      })
    )
  }
}
