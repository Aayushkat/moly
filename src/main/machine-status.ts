import type { Machine, MachineStatus, Reading } from '../shared/core-budget'

export class MachineStatusPublisher {
  private latest: MachineStatus | null = null

  constructor(
    private readonly machine: Machine,
    private readonly emit: (status: MachineStatus) => void
  ) {}

  current(): MachineStatus | null {
    return this.latest
  }

  sampled(reading: Reading, autoCeiling: number): void {
    const busyPct = Math.round((reading.load / this.machine.cores) * 100)
    if (this.latest?.busyPct === busyPct && this.latest.autoCeiling === autoCeiling) return
    this.latest = {
      cores: this.machine.cores,
      memoryGB: Math.round(this.machine.totalMemory / 1024 ** 3),
      busyPct,
      autoCeiling
    }
    this.emit(this.latest)
  }
}
