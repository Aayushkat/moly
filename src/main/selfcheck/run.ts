import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { messageOf } from '../../shared/errors'
import type {
  AccountHealth,
  AppState,
  CliCheck,
  MolyEvent,
  SelfCheckResult,
  VerifiedCliVersions
} from '../../shared/types'
import type { StartOptions } from '../agents/acp-session'
import { ProcessGroupTerminationError } from '../agents/process-group'
import { cliCheckState, selfCheckFailed } from '../../shared/cli-versions'
import { readCliVersions, type CliReading } from '../agents/cli-check'
import { SELF_CHECKS, type SelfCheck, type SelfCheckContext } from './checks'

export interface SelfCheckDeps {
  onRecord?: StartOptions['onRecord']
  onStopped?: StartOptions['onStopped']
  signal?: AbortSignal
  pathValue: string
  nodeRunner: string
  state: () => AppState
  health: () => Promise<AccountHealth[]>
  limits: SelfCheckContext['limits']
  record?: (versions: VerifiedCliVersions) => void
  emit?: (event: MolyEvent) => void
  checks?: SelfCheck[]
  versions?: (pathValue: string) => Promise<CliReading>
  molylabMcp?: SelfCheckContext['molylabMcp']
}

// Every check runs, so one run lists every failure.
export async function runSelfCheck(deps: SelfCheckDeps): Promise<CliCheck> {
  const { pathValue, state, record, emit } = deps
  const { current, readErrors } = await (deps.versions ?? readCliVersions)(pathValue)
  const tmpRoot = await mkdtemp(join(tmpdir(), 'moly-selfcheck-'))
  let check: CliCheck = {
    current,
    readErrors,
    verified: state().cliVerified,
    state: 'unverified',
    results: []
  }
  emit?.({ type: 'cli-check', check: { ...check, state: 'running' } })
  try {
    const health = await deps.health()
    const results: SelfCheckResult[] = []
    for (const selfCheck of deps.checks ?? SELF_CHECKS) {
      if (deps.signal?.aborted) break
      results.push(
        await runOne(selfCheck, {
          pathValue,
          nodeRunner: deps.nodeRunner,
          state,
          health,
          limits: deps.limits,
          tmpRoot,
          signal: deps.signal,
          onRecord: deps.onRecord,
          onStopped: deps.onStopped,
          molylabMcp: deps.molylabMcp
        })
      )
    }
    check = { ...check, results }
    if (deps.signal?.aborted) return check
    const verified = verifiedAfter(check)
    record?.(verified)
    check = {
      ...check,
      verified,
      state: cliCheckState(current, verified, readErrors, results)
    }
    return check
  } finally {
    emit?.({ type: 'cli-check', check })
    await rm(tmpRoot, { recursive: true, force: true })
  }
}

// An agent that failed, or whose version could not be read, keeps the version saved before.
function verifiedAfter({ current, readErrors, verified, results }: CliCheck): VerifiedCliVersions {
  const version = (agent: keyof VerifiedCliVersions): string | null =>
    readErrors[agent] !== null || selfCheckFailed(results, agent) ? verified[agent] : current[agent]
  return { claude: version('claude'), codex: version('codex') }
}

async function runOne(check: SelfCheck, ctx: SelfCheckContext): Promise<SelfCheckResult> {
  const { id, agent } = check
  try {
    return { id, agent, ...(await check.run(ctx)) }
  } catch (error) {
    if (error instanceof ProcessGroupTerminationError) throw error
    return { id, agent, state: 'failed', detail: messageOf(error) }
  }
}
