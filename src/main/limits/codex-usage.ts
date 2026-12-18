import type { LimitWindow } from '../../shared/types'
import { AppServerReplyError, openCodexAppServer } from '../codex/app-server-rpc'
import { ProcessGroupTerminationError } from '../agents/process-group'
import type { CliCommand } from '../agents/cli-command'
import { isRecord } from '../../shared/record'
import {
  UsageReadError,
  usageFailure,
  usageWindow,
  type LimitTarget,
  type UsageResult
} from './usage'

const SIGN_IN_ERROR = /unauthori|sign in|log ?in|refresh/i
const FIVE_HOUR_MINS = 300
const WEEK_MINS = 10_080
const DURATION_TOLERANCE_MINS = 1

interface CodexWindows {
  fiveHour: LimitWindow | null
  weekly: LimitWindow | null
}

export function codexWindows(rateLimits: Record<string, unknown>): CodexWindows {
  const result: CodexWindows = { fiveHour: null, weekly: null }
  for (const value of [rateLimits.primary, rateLimits.secondary]) {
    if (!isRecord(value) || typeof value.windowDurationMins !== 'number') continue
    const window = usageWindow(value.usedPercent, value.resetsAt)
    if (Math.abs(value.windowDurationMins - FIVE_HOUR_MINS) <= DURATION_TOLERANCE_MINS)
      result.fiveHour = window
    if (Math.abs(value.windowDurationMins - WEEK_MINS) <= DURATION_TOLERANCE_MINS)
      result.weekly = window
  }
  return result
}

export async function readCodexUsage(
  target: LimitTarget,
  deps: {
    appVersion: string
    codex: CliCommand
    pathValue: string
    cwd: string
    open?: typeof openCodexAppServer
    signal?: AbortSignal
  }
): Promise<UsageResult> {
  try {
    const rpc = await (deps.open ?? openCodexAppServer)({
      signal: deps.signal,
      codex: deps.codex,
      codexHome: target.configDir,
      cwd: deps.cwd,
      pathValue: deps.pathValue,
      appVersion: deps.appVersion
    })
    try {
      const response = await rpc.request<unknown>('account/rateLimits/read')
      if (!isRecord(response) || !isRecord(response.rateLimits)) return usageFailure('error')
      return { ok: true, ...codexWindows(response.rateLimits) }
    } finally {
      await rpc.close()
    }
  } catch (error) {
    if (error instanceof ProcessGroupTerminationError) throw error
    if (error instanceof AppServerReplyError && SIGN_IN_ERROR.test(error.serverMessage))
      return usageFailure('unauthorized')
    return usageFailure(error instanceof UsageReadError ? error.kind : 'error')
  }
}
