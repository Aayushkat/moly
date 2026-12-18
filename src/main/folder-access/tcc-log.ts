import { isWatched } from '../../shared/folder-access'
import { isRecord } from '../../shared/record'
import type { WatchedService } from '../../shared/types'

export interface AccessRefusal {
  service: WatchedService
  accessingPid: number
  accessingPath: string
  // When tccd logged the refusal, in ms; null when the line carries no time.
  loggedAt: number | null
}

const AUTH_DENIED = 0
const MAX_PENDING = 64

interface TccProcess {
  pid: number
  path: string
}

type TccEvent =
  | { kind: 'context'; msgId: string; service: string; preflight: boolean }
  | { kind: 'attribution'; msgId: string; responsibleId: string; accessing: TccProcess }
  | { kind: 'result'; msgId: string; authValue: number; loggedAt: number | null }

interface PendingRequest {
  service: WatchedService
  accessing?: TccProcess
}

const CONTEXT = /^AUTHREQ_CTX: msgID=([^,]+), .*\bservice=kTCCService(\w+), preflight=(yes|no),/
const ATTRIBUTION = /^AUTHREQ_ATTRIBUTION: msgID=([^,]+), attribution=\{(.*)\},?$/
const RESULT = /^AUTHREQ_RESULT: msgID=([^,]+), authValue=(\d+),/
// `log --style ndjson` times entries like 2026-12-10 12:02:21.790524+0400.
const LOG_TIME = /^(\d{4}-\d\d-\d\d) (\d\d:\d\d:\d\d)(\.\d{1,3})?\d*([+-]\d\d)(\d\d)$/
const PROCESS =
  /(responsible|accessing|requesting)=\{TCCDProcess: identifier=([^,]*), pid=(\d+),[^}]*?\bbinary_path=([^}]*)\}/g

function timeOf(timestamp: unknown): number | null {
  const parts = typeof timestamp === 'string' ? LOG_TIME.exec(timestamp) : null
  if (!parts) return null
  const [, day, time, fraction = '', zoneHours, zoneMinutes] = parts
  const at = Date.parse(`${day}T${time}${fraction}${zoneHours}:${zoneMinutes}`)
  return Number.isNaN(at) ? null : at
}

function entryOf(line: string): { message: string; loggedAt: number | null } | null {
  let entry: unknown
  try {
    entry = JSON.parse(line)
  } catch {
    return null
  }
  if (!isRecord(entry) || typeof entry.eventMessage !== 'string') return null
  return { message: entry.eventMessage, loggedAt: timeOf(entry.timestamp) }
}

// tccd names up to three processes. `requesting` sent the request: the process itself, or sandboxd
// asking on behalf of `accessing`. `responsible` is the app macOS charges, and is left out when the
// process answers for itself.
function attributionOf(msgId: string, body: string): TccEvent | null {
  const roles = new Map<string, TccProcess & { identifier: string }>()
  for (const [, role, identifier, pid, path] of body.matchAll(PROCESS))
    roles.set(role, { identifier, pid: Number(pid), path })
  const accessing = roles.get('accessing') ?? roles.get('requesting')
  if (!accessing) return null
  return {
    kind: 'attribution',
    msgId,
    responsibleId: (roles.get('responsible') ?? accessing).identifier,
    accessing: { pid: accessing.pid, path: accessing.path }
  }
}

function parseTccEvent(line: string): TccEvent | null {
  const entry = entryOf(line)
  if (entry === null) return null
  const { message } = entry
  const context = CONTEXT.exec(message)
  if (context)
    return {
      kind: 'context',
      msgId: context[1],
      service: context[2],
      preflight: context[3] === 'yes'
    }
  const attribution = ATTRIBUTION.exec(message)
  if (attribution) return attributionOf(attribution[1], attribution[2])
  const result = RESULT.exec(message)
  if (result)
    return {
      kind: 'result',
      msgId: result[1],
      authValue: Number(result[2]),
      loggedAt: entry.loggedAt
    }
  return null
}

/**
 * Reads `log stream --style ndjson` lines from the com.apple.TCC subsystem and returns a refusal when
 * macOS denied `bundleId` one of the watched services. tccd logs AUTHREQ_CTX, AUTHREQ_ATTRIBUTION and
 * AUTHREQ_RESULT in that order for one msgID; a request whose lines come otherwise yields nothing.
 */
export function createTccRefusalReader(bundleId: string): (line: string) => AccessRefusal | null {
  const pending = new Map<string, PendingRequest>()

  return (line) => {
    const event = parseTccEvent(line)
    if (!event) return null
    if (event.kind === 'context') {
      // A preflight only asks whether access is already granted. sandboxd preflights Full Disk Access
      // before every protected-folder check, so its denial is routine, not a refusal.
      if (event.preflight || !isWatched(event.service)) return null
      pending.delete(event.msgId)
      pending.set(event.msgId, { service: event.service })
      if (pending.size > MAX_PENDING) {
        const [oldest] = pending.keys()
        pending.delete(oldest)
      }
      return null
    }
    const request = pending.get(event.msgId)
    if (!request) return null
    if (event.kind === 'attribution') {
      if (event.responsibleId === bundleId) request.accessing = event.accessing
      else pending.delete(event.msgId)
      return null
    }
    pending.delete(event.msgId)
    if (!request.accessing || event.authValue !== AUTH_DENIED) return null
    return {
      service: request.service,
      accessingPid: request.accessing.pid,
      accessingPath: request.accessing.path,
      loggedAt: event.loggedAt
    }
  }
}
