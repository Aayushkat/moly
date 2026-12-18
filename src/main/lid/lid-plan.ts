import type { LidClosed, LidValues, PowerSource } from '../../shared/types'
import { POWER_SOURCES } from './powercfg'

/** What closing the lid should do while agents work: keep working on the adapter, or on battery too. */
export type LidChoice = Exclude<LidClosed, 'sleep'>

// Windows' LIDACTION index for "Do nothing".
const DO_NOTHING = 0

const CHOICE_SOURCES: Record<LidChoice, readonly PowerSource[]> = {
  adapter: ['ac'],
  battery: ['ac', 'dc']
}

/** The power sources on which the choice keeps work going with the lid closed. */
export function choiceSources(choice: LidChoice): readonly PowerSource[] {
  return CHOICE_SOURCES[choice]
}

/** The values to write for the choice; a value that already does nothing is left alone. */
export function lidTargets(choice: LidChoice, current: LidValues): Partial<LidValues> {
  const targets: Partial<LidValues> = {}
  for (const source of choiceSources(choice)) {
    if (current[source] !== DO_NOTHING) targets[source] = DO_NOTHING
  }
  return targets
}

/** The sources whose value is not what was written: Windows took the write but kept its own value. */
export function refusedSources(written: Partial<LidValues>, current: LidValues): PowerSource[] {
  return POWER_SOURCES.filter((source) => {
    const value = written[source]
    return value !== undefined && current[source] !== value
  })
}

/**
 * The original values to put back: only where the value is still what Moly set. A value changed since,
 * by the user or anyone else, is theirs and stays.
 */
export function lidRestores(
  original: LidValues,
  set: Partial<LidValues>,
  current: LidValues
): Partial<LidValues> {
  const restores: Partial<LidValues> = {}
  for (const source of POWER_SOURCES) {
    if (set[source] !== undefined && current[source] === set[source]) {
      restores[source] = original[source]
    }
  }
  return restores
}
