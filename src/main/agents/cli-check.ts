import { messageOf } from '../../shared/errors'
import type { AgentKind, CliCheck } from '../../shared/types'
import { agentEnv, findCliOnPath, readCliVersion } from './adapters'

export type CliReading = Pick<CliCheck, 'current' | 'readErrors'>

export interface OneCliReading {
  version: string | null
  error: string | null
}

// A CLI that is found but gives no version is reported, not taken for missing, and never blocks the others.
export async function readOneCli(kind: AgentKind, pathValue: string): Promise<OneCliReading> {
  try {
    const cli = await findCliOnPath(kind, pathValue)
    if (!cli) return { version: null, error: null }
    return {
      version: await readCliVersion(kind, cli, agentEnv(process.env, pathValue)),
      error: null
    }
  } catch (error) {
    return { version: null, error: messageOf(error) }
  }
}

export async function readCliVersions(pathValue: string): Promise<CliReading> {
  const [claude, codex, grok] = await Promise.all([
    readOneCli('claude', pathValue),
    readOneCli('codex', pathValue),
    readOneCli('grok', pathValue)
  ])
  return {
    current: { claude: claude.version, codex: codex.version, grok: grok.version },
    readErrors: { claude: claude.error, codex: codex.error, grok: grok.error }
  }
}

export { cliCheckState } from '../../shared/cli-versions'
