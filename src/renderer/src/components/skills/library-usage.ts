import type { AgentKind, LibrarySkill, SkillUsage, SkillsScope } from '../../../../shared/types'
import { ageLabel } from '../../format'
import { t } from '../../strings/t'
import { unknownUseText } from './tidy-text'
import { managed } from './view-model'

// Unknown use never reads as unused: runs of the listed agents are not counted, and with no
// agents listed Claude history has not been read yet.
export type LibraryUse =
  | { kind: 'counted'; calls: number; lastCall: string }
  | { kind: 'unknown'; agents: AgentKind[] }
  | { kind: 'unused' }

export const LIBRARY_ORDERS = ['mostUsed', 'leastRecentlyUsed', 'name', 'recentlyAdded'] as const

export type LibraryOrder = (typeof LIBRARY_ORDERS)[number]

// A stored order an older or newer build wrote reads as the default.
export const libraryOrder = (stored: string | null): LibraryOrder =>
  LIBRARY_ORDERS.find((order) => order === stored) ?? 'mostUsed'

export interface LibraryRow {
  skill: Pick<LibrarySkill, 'name' | 'addedAt'>
  use: LibraryUse
}

// History names a plugin's copy with its pack, so a library skill matches the bare name only.
export function libraryUse(
  skill: Pick<LibrarySkill, 'name'>,
  scopes: readonly SkillsScope[],
  usage: SkillUsage | null
): LibraryUse {
  const use = usage?.skills.find(({ name, pack }) => name === skill.name && pack === undefined)
  if (use) return { kind: 'counted', calls: use.calls, lastCall: use.lastCall }
  const agents = [
    ...new Set(
      scopes.flatMap(({ targets }) =>
        targets
          .filter((target) => target.vendor !== 'claude' && managed(target.states[skill.name]))
          .map((target) => target.vendor)
      )
    )
  ]
  return usage === null || agents.length > 0 ? { kind: 'unknown', agents } : { kind: 'unused' }
}

export function libraryUseLabel(use: LibraryUse, now: Date): string {
  switch (use.kind) {
    case 'counted':
      return t('skills.libraryUsed', { calls: use.calls, age: ageLabel(use.lastCall, now) })
    case 'unused':
      return t('skills.libraryUnused')
    case 'unknown':
      return use.agents.length > 0 ? unknownUseText(use.agents) : t('skills.libraryUsePending')
  }
}

export const LIBRARY_FILTERS = ['all', 'inUse', 'notInUse', 'notUsed30', 'updates'] as const

export type LibraryFilter = (typeof LIBRARY_FILTERS)[number]

// "In use" means turned on somewhere; "notUsed30" is about calls counted from history.
export function matchesLibraryFilter(
  filter: LibraryFilter,
  { on, use, pending }: { on: boolean; use: LibraryUse; pending: boolean }
): boolean {
  switch (filter) {
    case 'all':
      return true
    case 'inUse':
      return on
    case 'notInUse':
      return !on
    case 'notUsed30':
      return use.kind === 'unused'
    case 'updates':
      return pending
  }
}

const byName = (a: LibraryRow, b: LibraryRow): number => a.skill.name.localeCompare(b.skill.name)

const calls = (use: LibraryUse): number => (use.kind === 'counted' ? use.calls : 0)

const lastCallTime = (use: LibraryUse): number =>
  use.kind === 'counted' ? Date.parse(use.lastCall) : 0

const MOST_USED_RANK: Record<LibraryUse['kind'], number> = { counted: 0, unused: 1, unknown: 2 }
const LEAST_RECENT_RANK: Record<LibraryUse['kind'], number> = { unused: 0, counted: 1, unknown: 2 }

const ORDERS: Record<LibraryOrder, (a: LibraryRow, b: LibraryRow) => number> = {
  mostUsed: (a, b) =>
    MOST_USED_RANK[a.use.kind] - MOST_USED_RANK[b.use.kind] ||
    calls(b.use) - calls(a.use) ||
    byName(a, b),
  leastRecentlyUsed: (a, b) =>
    LEAST_RECENT_RANK[a.use.kind] - LEAST_RECENT_RANK[b.use.kind] ||
    lastCallTime(a.use) - lastCallTime(b.use) ||
    byName(a, b),
  name: byName,
  recentlyAdded: (a, b) => Date.parse(b.skill.addedAt) - Date.parse(a.skill.addedAt) || byName(a, b)
}

export const sortLibrary = <Row extends LibraryRow>(
  rows: readonly Row[],
  order: LibraryOrder
): Row[] => rows.toSorted(ORDERS[order])
