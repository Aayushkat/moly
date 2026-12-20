import { createHash } from 'node:crypto'
import type { LimitWindow, ModelWindow, UsageFailureKind } from '../../shared/types'
import { MODEL_FAMILIES, modelFamily } from '../../shared/model-family'
import { messageOf } from '../../shared/errors'
import { claudeCredentials, type ClaudeCredentials } from '../secrets/claude-credentials'
import { isRecord } from '../../shared/record'
import { usageFailure, usageWindow, type LimitTarget, type UsageResult } from './usage'

const USAGE_TIMEOUT_MS = 10_000
const RETRY_AFTER_CAP_MS = 86_400_000

export interface ClaudeSignIn {
  accessToken: string
  /** Epoch milliseconds, or null when the copy does not say. */
  expiresAt: number | null
}

// Several copies can exist for one folder; the one that expires last is the one the CLI wrote last.
export async function readClaudeSignIn(
  configDir: string | null,
  source: ClaudeCredentials = claudeCredentials(),
  signal?: AbortSignal
): Promise<ClaudeSignIn | null> {
  let freshest: ClaudeSignIn | null = null
  for (const value of await source.read(configDir, signal)) {
    let parsed: unknown
    try {
      parsed = JSON.parse(value)
    } catch {
      continue
    }
    if (!isRecord(parsed) || !isRecord(parsed.claudeAiOauth)) continue
    const { accessToken, expiresAt } = parsed.claudeAiOauth
    if (typeof accessToken !== 'string' || accessToken.length === 0) continue
    const copy = { accessToken, expiresAt: typeof expiresAt === 'number' ? expiresAt : null }
    if (!freshest || (copy.expiresAt ?? -Infinity) > (freshest.expiresAt ?? -Infinity)) {
      freshest = copy
    }
  }
  return freshest
}

export async function readClaudeAccessToken(
  configDir: string | null,
  source: ClaudeCredentials = claudeCredentials(),
  signal?: AbortSignal
): Promise<string | null> {
  return (await readClaudeSignIn(configDir, source, signal))?.accessToken ?? null
}

// These field names are undocumented and may change: unknown rows and fields are skipped rather
// than failing the read.
function parseWeeklyModels(body: Record<string, unknown>): ModelWindow[] {
  const readings = new Map<ModelWindow['family'], LimitWindow>()
  const keep = (family: ModelWindow['family'] | null, window: LimitWindow | null): void => {
    if (family && window && window.usedPct > (readings.get(family)?.usedPct ?? -1)) {
      readings.set(family, window)
    }
  }
  if (Array.isArray(body.limits)) {
    for (const row of body.limits) {
      if (!isRecord(row) || row.kind !== 'weekly_scoped') continue
      const model = isRecord(row.scope) && isRecord(row.scope.model) ? row.scope.model : null
      const label = typeof model?.display_name === 'string' ? model.display_name : null
      keep(modelFamily(label), usageWindow(row.percent, row.resets_at))
    }
  }
  for (const family of MODEL_FAMILIES) {
    const field = body[`seven_day_${family}`]
    if (isRecord(field)) keep(family, usageWindow(field.utilization, field.resets_at))
  }
  return MODEL_FAMILIES.flatMap((family) => {
    const window = readings.get(family)
    return window ? [{ family, ...window }] : []
  })
}

export async function fetchClaudeUsage(
  token: string,
  appVersion: string,
  fetchImpl: typeof fetch = fetch,
  signal?: AbortSignal
): Promise<UsageResult> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), USAGE_TIMEOUT_MS)
  try {
    const response = await fetchImpl('https://api.anthropic.com/api/oauth/usage', {
      headers: {
        Authorization: `Bearer ${token}`,
        'anthropic-beta': 'oauth-2025-04-20',
        'User-Agent': `moly-lab/${appVersion}`
      },
      signal: signal ? AbortSignal.any([controller.signal, signal]) : controller.signal
    })
    if (!response.ok) {
      if (response.status === 401) return usageFailure('unauthorized')
      const body = await response.text()
      const clientNotAllowed =
        /client.*not (allowed|supported)|unsupported client|user.?agent/i.test(body)
      if (
        response.status === 403 ||
        (response.status >= 400 && response.status < 500 && /client|user.?agent/i.test(body))
      ) {
        return { ...usageFailure('refused'), clientNotAllowed }
      }
      if (response.status === 429) {
        const retry = response.headers.get('retry-after')?.trim() ?? ''
        const delay = /^\d+$/.test(retry) ? Number(retry) * 1000 : Date.parse(retry) - Date.now()
        return {
          ...usageFailure('rate-limited'),
          retryAfterMs: Number.isFinite(delay)
            ? Math.max(0, Math.min(RETRY_AFTER_CAP_MS, delay))
            : null
        }
      }
      return usageFailure('error')
    }
    const body: unknown = await response.json()
    if (!isRecord(body)) return usageFailure('error')
    const map = (value: unknown): LimitWindow | null =>
      isRecord(value) ? usageWindow(value.utilization, value.resets_at) : null
    const weeklyModels = parseWeeklyModels(body)
    return {
      ok: true,
      fiveHour: map(body.five_hour),
      weekly: map(body.seven_day),
      ...(weeklyModels.length > 0 && { weeklyModels })
    }
  } catch {
    return usageFailure('error')
  } finally {
    clearTimeout(timer)
  }
}

const tokenHash = (token: string): string => createHash('sha256').update(token).digest('hex')

const isExpired = (signIn: ClaudeSignIn, now: number): boolean =>
  signIn.expiresAt !== null && signIn.expiresAt <= now

export async function claudeSignInWorks(
  configDir: string | null,
  appVersion: string,
  signal: AbortSignal,
  source: ClaudeCredentials = claudeCredentials(),
  fetchImpl: typeof fetch = fetch
): Promise<boolean> {
  const signIn = await readClaudeSignIn(configDir, source, signal)
  if (!signIn || isExpired(signIn, Date.now())) return false
  const result = await fetchClaudeUsage(signIn.accessToken, appVersion, fetchImpl, signal)
  return result.ok || result.kind !== 'unauthorized'
}

type RenewableFailure = 'unauthorized' | 'expired'
const renewable = (kind: UsageFailureKind): kind is RenewableFailure =>
  kind === 'unauthorized' || kind === 'expired'

// Only the CLI renews the access token, and only when it runs. Moly never renews it itself, so it
// cannot race the CLI rotating the refresh token. A token stays failed until its copy changes; a
// renewal that does not run leaves it unremembered, so the next read tries again.
export class ClaudeUsageReader {
  private readonly failed = new Map<string, RenewableFailure>()
  constructor(
    private readonly deps: {
      appVersion: string
      renewSignIn: (configDir: string | null, signal?: AbortSignal) => Promise<void>
      readSignIn?: typeof readClaudeSignIn
      fetchImpl?: typeof fetch
    }
  ) {}

  async read(target: LimitTarget, signal?: AbortSignal): Promise<UsageResult> {
    try {
      const signIn = await this.signIn(target, signal)
      if (!signIn) return usageFailure('no-token')
      const first = await this.attempt(signIn, signal)
      if (first.ok || !renewable(first.kind) || this.failed.has(tokenHash(signIn.accessToken))) {
        return first
      }
      if (!(await this.renewed(target, signal))) return first
      this.failed.set(tokenHash(signIn.accessToken), first.kind)
      const renewed = await this.signIn(target, signal)
      if (!renewed) return usageFailure('no-token')
      const second = await this.attempt(renewed, signal)
      if (!second.ok && renewable(second.kind)) {
        this.failed.set(tokenHash(renewed.accessToken), second.kind)
      }
      return second
    } catch {
      return usageFailure('error')
    }
  }

  private async attempt(signIn: ClaudeSignIn, signal?: AbortSignal): Promise<UsageResult> {
    const known = this.failed.get(tokenHash(signIn.accessToken))
    if (known) return usageFailure(known)
    if (isExpired(signIn, Date.now())) return usageFailure('expired')
    return this.fetch(signIn.accessToken, signal)
  }

  private async renewed(target: LimitTarget, signal?: AbortSignal): Promise<boolean> {
    try {
      await this.deps.renewSignIn(target.configDir, signal)
      return true
    } catch (error) {
      console.warn(`Renewing a Claude sign-in for its usage read failed: ${messageOf(error)}`)
      return false
    }
  }

  private signIn(target: LimitTarget, signal?: AbortSignal): Promise<ClaudeSignIn | null> {
    return (this.deps.readSignIn ?? readClaudeSignIn)(target.configDir, undefined, signal)
  }

  private fetch(token: string, signal?: AbortSignal): Promise<UsageResult> {
    return fetchClaudeUsage(token, this.deps.appVersion, this.deps.fetchImpl, signal)
  }
}
