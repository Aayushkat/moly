import { mkdir, readFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { SKILL_PACK_KINDS, type SkillsSnapshot } from '../../shared/types'
import { writeAtomically } from '../atomic-write'
import { atPath, unlessCode } from '../errno'

// Bump whenever the shape of SkillsSnapshot changes, so an older cache is ignored.
const VERSION = 5

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function isTarget(value: unknown): boolean {
  return (
    isRecord(value) &&
    typeof value.id === 'string' &&
    typeof value.vendor === 'string' &&
    typeof value.skillsDir === 'string' &&
    isRecord(value.states) &&
    isRecord(value.links) &&
    Array.isArray(value.foreign) &&
    Array.isArray(value.suites) &&
    Array.isArray(value.synced) &&
    Array.isArray(value.legacy)
  )
}

function isPackSkill(value: unknown): boolean {
  return (
    isRecord(value) &&
    typeof value.name === 'string' &&
    typeof value.description === 'string' &&
    typeof value.path === 'string' &&
    typeof value.size === 'number' &&
    typeof value.estimatedTokens === 'number' &&
    (value.installedAt === undefined || typeof value.installedAt === 'number') &&
    (value.fromLibrary === undefined || typeof value.fromLibrary === 'boolean') &&
    (value.error === undefined || typeof value.error === 'string')
  )
}

function isPack(value: unknown): boolean {
  return (
    isRecord(value) &&
    typeof value.id === 'string' &&
    SKILL_PACK_KINDS.some((kind) => kind === value.kind) &&
    typeof value.name === 'string' &&
    typeof value.source === 'string' &&
    Array.isArray(value.skills) &&
    value.skills.every(isPackSkill) &&
    typeof value.size === 'number' &&
    typeof value.oldVersionsSize === 'number'
  )
}

function isScope(value: unknown): boolean {
  return isRecord(value) && Array.isArray(value.targets) && value.targets.every(isTarget)
}

function isSnapshot(value: unknown): value is SkillsSnapshot {
  return (
    isRecord(value) &&
    Array.isArray(value.skills) &&
    Array.isArray(value.scopes) &&
    value.scopes.every(isScope) &&
    Array.isArray(value.presets) &&
    Array.isArray(value.skillFlows) &&
    Array.isArray(value.packs) &&
    value.packs.every(isPack) &&
    Array.isArray(value.packErrors) &&
    value.packErrors.every((error) => typeof error === 'string')
  )
}

function isCacheFile(value: unknown): value is { snapshot: SkillsSnapshot } {
  return isRecord(value) && value.version === VERSION && isSnapshot(value.snapshot)
}

export interface SkillsScanCache {
  cached(): Promise<SkillsSnapshot | null>
  peek(): Promise<SkillsSnapshot | null>
  read(): Promise<SkillsSnapshot>
  refresh(): Promise<SkillsSnapshot>
}

// `cached` is the first call when the Skills screen opens, so `onOpen` runs once per open, before the refresh; `peek` reads the same file for other callers without that.
// `read` scans after any running scan ends; `refresh` joins a running scan. Scans never overlap, so cache writes keep their order.
export function skillsScanCache({
  file,
  scan,
  onOpen
}: {
  file: () => string
  scan: () => Promise<SkillsSnapshot>
  onOpen: () => void
}): SkillsScanCache {
  let running: Promise<SkillsSnapshot> | null = null
  const scanAndStore = async (): Promise<SkillsSnapshot> => {
    const snapshot = await scan()
    try {
      const path = file()
      await atPath(path, mkdir(dirname(path), { recursive: true }))
      await atPath(path, writeAtomically(path, JSON.stringify({ version: VERSION, snapshot })))
    } catch (error) {
      console.error('Saving the skills scan cache failed', error)
    }
    return snapshot
  }
  const startAfter = (previous: Promise<SkillsSnapshot> | null): Promise<SkillsSnapshot> => {
    const next = (async () => {
      if (previous) await previous.catch(() => undefined)
      return scanAndStore()
    })()
    running = next
    const clear = (): void => {
      if (running === next) running = null
    }
    next.then(clear, clear)
    return next
  }
  const peek = async (): Promise<SkillsSnapshot | null> => {
    const text = await unlessCode('ENOENT', null, readFile(file(), 'utf8'))
    if (text === null) return null
    try {
      const parsed: unknown = JSON.parse(text)
      if (isCacheFile(parsed)) return parsed.snapshot
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error
    }
    return null
  }
  return {
    read: () => startAfter(running),
    refresh: () => running ?? startAfter(null),
    cached() {
      onOpen()
      return peek()
    },
    peek
  }
}
