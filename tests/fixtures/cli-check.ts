import type { CliReading } from '../../src/main/agents/cli-check'
import type { CliReadErrors, CliVersions } from '../../src/shared/types'

export const NO_READ_ERRORS: CliReadErrors = { claude: null, codex: null, grok: null }

export function readable(current: CliVersions): CliReading {
  return { current, readErrors: NO_READ_ERRORS }
}
