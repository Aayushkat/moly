import { messageOf } from '../../shared/errors'
import { DAY_MS } from '../../shared/sessions'
import {
  ADVICE_AGES,
  type AdviceAges,
  type AutoCleanup,
  type CleanupRun,
  type AdviceResult,
  addKept,
  CLEANUP_ITEM_LIMIT,
  type FreeKind,
  type FreeRequest,
  type FreeTarget,
  type StorageAdvice
} from '../../shared/storage'
import { plural, t } from '../../renderer/src/strings/t'

const CHECK_MS = 3_600_000
const MIN_IDLE_MS = 10 * 60_000
const RETRY_MS = 5 * 60_000

export class StorageCleaner {
  private advice: StorageAdvice = { items: [], freed: {}, checking: false, freeing: false }
  private timer: NodeJS.Timeout | null = null
  private retryTimer: NodeJS.Timeout | null = null
  private work: Promise<void> = Promise.resolve()
  private disposed = false

  constructor(
    private readonly d: {
      advise: (ages: AdviceAges) => Promise<AdviceResult>
      // Checks the target again, frees it and says what went; throws when it was kept.
      free: (kind: FreeKind, id: string, ages: AdviceAges) => Promise<string>
      label: (kind: FreeKind, id: string) => string
      settings: () => AutoCleanup
      lastRun: () => CleanupRun | null
      record: (run: CleanupRun) => void
      freed: () => void
      emit: (advice: StorageAdvice) => void
      now: () => number
      idleMs: () => number
    }
  ) {}

  start(): void {
    if (this.disposed) return
    this.timer ??= setInterval(() => this.tick(), CHECK_MS)
    void this.refresh()
  }

  refresh(): Promise<void> {
    return this.queue(() => this.check())
  }

  // A renderer that loads after the last check would otherwise show nothing until the next one.
  publish(): void {
    if (!this.disposed) this.d.emit(this.advice)
  }

  // Frees only targets the person confirmed that are still in the advice and still qualify.
  free(requests: FreeRequest[]): Promise<void> {
    return this.queue(async () => {
      const problems: string[] = []
      this.set({ freeing: true })
      try {
        for (const { kind, ids } of requests) {
          const advised = this.advice.items.find((item) => item.kind === kind)?.targets ?? []
          for (const id of ids) {
            const target = advised.find((one) => one.id === id)
            if (!target) {
              problems.push(t('storage.changed'))
              continue
            }
            try {
              await this.d.free(kind, id, ADVICE_AGES)
              this.addFreed(kind, target)
            } catch (error) {
              problems.push(messageOf(error))
            }
          }
        }
      } finally {
        this.d.freed()
        await this.check()
        this.set({ freeing: false })
      }
      if (problems.length > 0)
        throw new Error(plural('storage.freeFailed', problems.length, { reason: problems[0] }))
    })
  }

  dispose(): void {
    this.disposed = true
    if (this.timer) clearInterval(this.timer)
    this.timer = null
    if (this.retryTimer) clearTimeout(this.retryTimer)
    this.retryTimer = null
  }

  private tick(reason: 'hourly' | 'idle-retry' = 'hourly'): void {
    this.queue(async () => {
      if (this.disposed) return
      if (this.retryTimer) clearTimeout(this.retryTimer)
      this.retryTimer = null
      const settings = this.d.settings()
      const last = this.d.lastRun()
      const due = settings.on && (!last || this.d.now() - Date.parse(last.at) >= DAY_MS)
      if (due && this.d.idleMs() >= MIN_IDLE_MS) return this.clean(settings)
      if (due) {
        this.retryTimer = setTimeout(() => this.tick('idle-retry'), RETRY_MS)
      }
      if (reason === 'hourly') await this.check()
    }).catch((error: unknown) => console.error(t('storage.cleanupFailed'), error))
  }

  private async clean(settings: AutoCleanup): Promise<void> {
    const ages = {
      worktrees: settings.ageDays,
      packages: settings.ageDays,
      chats: settings.ageDays
    }
    const went: string[] = []
    let bytes = 0
    const advice = await this.d.advise(ages)
    const kept = advice.kept
      .filter((group) => settings.kinds.includes(group.kind))
      .map((group) => ({ ...group, labels: [...group.labels] }))
    for (const item of advice.items) {
      if (!settings.kinds.includes(item.kind)) continue
      for (const target of item.targets) {
        if (this.disposed) return
        try {
          went.push(await this.d.free(item.kind, target.id, ages))
          bytes += target.bytes
          this.addFreed(item.kind, target)
        } catch (error) {
          addKept(
            kept,
            item.kind,
            'refused',
            `${this.d.label(item.kind, target.id)} · ${messageOf(error)}`
          )
        }
      }
    }
    this.d.record({
      at: new Date(this.d.now()).toISOString(),
      bytes,
      ageDays: settings.ageDays,
      kept,
      items: went.slice(0, CLEANUP_ITEM_LIMIT),
      more: Math.max(0, went.length - CLEANUP_ITEM_LIMIT)
    })
    if (went.length > 0) this.d.freed()
    await this.check()
  }

  private async check(): Promise<void> {
    if (this.disposed) return
    this.set({ checking: true })
    try {
      this.set({ items: (await this.d.advise(ADVICE_AGES)).items })
    } catch (error) {
      console.error(t('storage.adviceFailed'), error)
    } finally {
      this.set({ checking: false })
    }
  }

  private addFreed(kind: FreeKind, target: FreeTarget): void {
    this.set({
      freed: { ...this.advice.freed, [kind]: [...(this.advice.freed[kind] ?? []), target] }
    })
  }

  private set(patch: Partial<StorageAdvice>): void {
    this.advice = { ...this.advice, ...patch }
    if (!this.disposed) this.d.emit(this.advice)
  }

  private queue(job: () => Promise<void>): Promise<void> {
    const next = this.work.then(job)
    this.work = next.catch(() => undefined)
    return next
  }
}
