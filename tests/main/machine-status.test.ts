import { expect, it, vi } from 'vitest'
import { MachineStatusPublisher } from '../../src/main/machine-status'

it.each([
  { cores: 4, memoryGB: 8, ceiling: 3 },
  { cores: 10, memoryGB: 32, ceiling: 9 },
  { cores: 24, memoryGB: 64, ceiling: 21 }
])(
  'publishes the displayed values and the current Auto choice for %o',
  ({ cores, memoryGB, ceiling }) => {
    const machine = { cores, totalMemory: memoryGB * 1024 ** 3 }
    const emit = vi.fn()
    const publisher = new MachineStatusPublisher(machine, emit)
    const reading = { load: cores * 0.8, busyCores: 0, memoryUsedPct: 60 }
    expect(publisher.current()).toBeNull()
    const sample = (): void => {
      publisher.sampled(reading)
    }
    sample()
    expect(emit).toHaveBeenLastCalledWith({
      cores,
      memoryGB,
      busyPct: 80,
      autoCeiling: ceiling
    })
    const first = publisher.current()
    reading.load += cores * 0.001
    sample()
    expect(emit).toHaveBeenCalledTimes(1)
    expect(publisher.current()).toBe(first)
    reading.load = cores * 1.5
    sample()
    sample()
    expect(emit).toHaveBeenCalledTimes(2)
    sample()
    expect(emit).toHaveBeenCalledTimes(2)
    expect(emit).toHaveBeenLastCalledWith({
      cores,
      memoryGB,
      busyPct: 150,
      autoCeiling: ceiling
    })
  }
)
