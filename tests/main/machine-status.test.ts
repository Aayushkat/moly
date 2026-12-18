import { expect, it, vi } from 'vitest'
import { MachineStatusPublisher } from '../../src/main/machine-status'
import { HeavyWork } from '../../src/main/heavy-work'

it.each([
  { cores: 4, memoryGB: 8 },
  { cores: 10, memoryGB: 32 },
  { cores: 24, memoryGB: 64 }
])('publishes the displayed values and the current Auto choice for %o', ({ cores, memoryGB }) => {
  const machine = { cores, totalMemory: memoryGB * 1024 ** 3 }
  const emit = vi.fn()
  const publisher = new MachineStatusPublisher(machine, emit)
  const reading = { load: cores * 0.8, memoryUsedPct: 60 }
  const heavyWork = new HeavyWork(
    machine,
    { load: () => reading.load, memoryUsedPct: async () => 60 },
    () => {}
  )
  expect(publisher.current()).toBeNull()
  const sample = (): void => {
    heavyWork.sampled(reading)
    publisher.sampled(reading, heavyWork.autoCeiling())
  }
  sample()
  expect(emit).toHaveBeenLastCalledWith({
    cores,
    memoryGB,
    busyPct: 80,
    autoCeiling: heavyWork.autoCeiling()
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
  expect(emit).toHaveBeenCalledTimes(3)
  expect(emit).toHaveBeenLastCalledWith({
    cores,
    memoryGB,
    busyPct: 150,
    autoCeiling: heavyWork.autoCeiling()
  })
})
