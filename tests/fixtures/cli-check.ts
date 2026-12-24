import type { CliReading } from '../../src/main/agents/cli-check'
import type { SelfCheckContext } from '../../src/main/selfcheck/checks'
import type { SelfCheckDeps } from '../../src/main/selfcheck/run'
import type { CliReadErrors, CliVersions } from '../../src/shared/types'

export const NO_READ_ERRORS: CliReadErrors = { claude: null, codex: null, grok: null }

export function readable(current: CliVersions): CliReading {
  return { current, readErrors: NO_READ_ERRORS }
}

const limits: SelfCheckContext['limits'] = { snapshot: () => null, exhaustedUntil: () => null }

/** What one check is told about the logins when nothing is wrong with any of them. */
export const LOGINS_WORK: Pick<SelfCheckContext, 'health' | 'limits'> = { health: [], limits }

/** The same for a whole run, which reads the health itself. */
export const RUN_LOGINS_WORK: Pick<SelfCheckDeps, 'health' | 'limits'> = {
  health: async () => [],
  limits
}
