import type { LidValues, PowerSource } from '../../shared/types'
import type { Restored } from './lid-action'
import { POWER_SOURCES } from './powercfg'

export function lidSources(values: Partial<LidValues>): PowerSource[] {
  return POWER_SOURCES.filter((source) => values[source] !== undefined)
}

/** The values as a log reads them, e.g. `ac:1,dc:2`. */
export function lidValuesText(lid: Partial<LidValues>): string {
  const set = lidSources(lid).map((source) => `${source}:${lid[source]}`)
  return set.length > 0 ? set.join(',') : 'none'
}

export function restoredEvent(reason: string, { backup, restored }: Restored): string {
  return `restored ${reason} scheme=${backup.scheme} original=${lidValuesText(backup.original)} restored=${lidValuesText(restored)}`
}

/** Writes lid events to start.log, stamped with the time and the power source. */
export function lidEventLog(
  write: (line: string) => void,
  powerSource: () => PowerSource
): (event: string) => void {
  return (event) => write(`${new Date().toISOString()} lid power=${powerSource()} ${event}`)
}
