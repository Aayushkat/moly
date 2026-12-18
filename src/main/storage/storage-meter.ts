import type { StorageKey, StorageReport } from '../../shared/storage'
import { t } from '../../renderer/src/strings/t'
import type { Measurement } from './measure'

const STORAGE_REFRESH_MS = 3_600_000

export class StorageMeter {
  private report: StorageReport
  private timer: NodeJS.Timeout | null = null
  private running = false
  private disposed = false

  constructor(
    private readonly d: {
      measure: () => Promise<Measurement>
      places: Record<StorageKey, string>
      openTargets: Record<StorageKey, string>
      openPath: (path: string) => Promise<string>
      stuckDeletes: () => readonly string[]
      emit: (report: StorageReport) => void
    }
  ) {
    this.report = {
      bytes: {},
      measuring: false,
      failed: false,
      places: d.places,
      stuckDeletes: []
    }
  }

  open(): void {
    if (this.disposed) return
    this.timer ??= setInterval(() => void this.measure(), STORAGE_REFRESH_MS)
    void this.measure()
    this.send()
  }

  async show(key: StorageKey): Promise<void> {
    const problem = await this.d.openPath(this.d.openTargets[key])
    if (problem) throw new Error(t('storage.showFailed', { place: this.d.places[key] }))
  }

  dispose(): void {
    this.disposed = true
    if (this.timer) clearInterval(this.timer)
    this.timer = null
  }

  private send(): void {
    this.report = { ...this.report, stuckDeletes: this.d.stuckDeletes() }
    this.d.emit(this.report)
  }

  private async measure(): Promise<void> {
    if (this.running) return
    this.running = true
    this.report = { ...this.report, measuring: true }
    try {
      const { bytes, errors } = await this.d.measure()
      for (const error of errors) console.error(t('storage.measureFailed'), error)
      this.report = {
        ...this.report,
        bytes: { ...this.report.bytes, ...bytes },
        failed: errors.length > 0
      }
    } catch (error) {
      console.error(t('storage.measureFailed'), error)
      this.report = { ...this.report, failed: true }
    } finally {
      this.running = false
      this.report = { ...this.report, measuring: false }
      if (!this.disposed) this.send()
    }
  }
}
