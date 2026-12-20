import type { LimitWindow, ModelWindow, Vendor, UsageFailureKind } from '../../shared/types'
import { t } from '../../renderer/src/strings/t'

export interface LimitTarget {
  id: string
  vendor: Vendor
  configDir: string | null
}

export class UsageReadError extends Error {
  constructor(readonly kind: UsageFailureKind) {
    super(t(`errors.usage.${kind}`))
  }
}
export type UsageResult =
  | {
      ok: true
      fiveHour: LimitWindow | null
      weekly: LimitWindow | null
      weeklyModels?: ModelWindow[]
    }
  | {
      ok: false
      kind: UsageFailureKind
      retryAfterMs: number | null
      message: string
      clientNotAllowed?: boolean
    }

export function usageFailure(kind: UsageFailureKind): Extract<UsageResult, { ok: false }> {
  return { ok: false, kind, retryAfterMs: null, message: t(`errors.usage.${kind}`) }
}

export function usedPct(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.max(0, Math.min(100, value))
    : null
}

export function parseResetsAt(reset: unknown): string | null {
  if (reset === null || reset === undefined) return null
  let timestamp: number
  if (typeof reset === 'number' || (typeof reset === 'string' && /^\d+(\.\d+)?$/.test(reset))) {
    const epoch = Number(reset)
    timestamp = epoch < 1e12 ? epoch * 1000 : epoch
  } else if (typeof reset === 'string') {
    timestamp = Date.parse(reset)
  } else return null
  const date = new Date(timestamp)
  if (!Number.isFinite(date.getTime())) return null
  return date.toISOString()
}

export function usageWindow(used: unknown, reset: unknown): LimitWindow | null {
  const pct = usedPct(used)
  const resetsAt = parseResetsAt(reset)
  if (pct === null || (resetsAt === null && reset !== null && reset !== undefined)) return null
  return { usedPct: pct, resetsAt }
}
