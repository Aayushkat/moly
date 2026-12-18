import type { SkillFlowTotals, WorkItem } from '../../shared/types'
import { countedDecision, type ItemChecks } from './work-items'

const STATS_DAYS = 90

type Counts = Omit<SkillFlowTotals, 'skill'>

// Numbers only: per day, per skill.
export interface Stats {
  days: Record<string, Record<string, Counts>>
}

const DAY_MS = 86_400_000
const zero = (): Counts => ({
  items: 0,
  remarks: 0,
  outside: 0,
  fixed: 0,
  declined: 0,
  selfChecks: 0
})

const add = (a: Counts, b: Counts): Counts => ({
  items: a.items + b.items,
  remarks: a.remarks + b.remarks,
  outside: a.outside + b.outside,
  fixed: a.fixed + b.fixed,
  declined: a.declined + b.declined,
  selfChecks: a.selfChecks + b.selfChecks
})

function withRow(stats: Stats, day: string, skill: string, change: (row: Counts) => Counts): Stats {
  const rows = stats.days[day] ?? {}
  return { days: { ...stats.days, [day]: { ...rows, [skill]: change(rows[skill] ?? zero()) } } }
}

// A work item is counted once, on the day it is done: its steps, and what each step's remarks came to.
export function countDone(
  stats: Stats,
  day: string,
  item: Pick<WorkItem, 'steps'>,
  checks: ItemChecks
): Stats {
  return item.steps.reduce((total, { skill, status }) => {
    const findings = checks.reports[skill]?.findings ?? []
    const decided = findings.flatMap(({ id }) => countedDecision(checks, id)?.outcome ?? [])
    const delta: Counts = {
      items: 1,
      remarks: findings.length,
      outside: findings.filter(({ scope }) => scope === 'repo').length,
      fixed: decided.filter((outcome) => outcome === 'applied').length,
      declined: decided.filter((outcome) => outcome === 'rejected').length,
      selfChecks: status === 'self-check' ? 1 : 0
    }
    return withRow(total, day, skill, (row) => add(row, delta))
  }, stats)
}

// Fix it anyway on a counted work item: the day's row only, and only while a declined count is left.
export function moveToFixed(stats: Stats, day: string, skill: string): Stats {
  if ((stats.days[day]?.[skill]?.declined ?? 0) < 1) return stats
  return withRow(stats, day, skill, (row) => ({
    ...row,
    fixed: row.fixed + 1,
    declined: row.declined - 1
  }))
}

export function pruneStats(stats: Stats, today: string): Stats {
  return {
    days: Object.fromEntries(
      Object.entries(stats.days).filter(
        ([day]) => (Date.parse(today) - Date.parse(day)) / DAY_MS <= STATS_DAYS
      )
    )
  }
}

export function skillTotals(stats: Stats, today: string): SkillFlowTotals[] {
  const totals = new Map<string, Counts>()
  for (const rows of Object.values(pruneStats(stats, today).days))
    for (const [skill, row] of Object.entries(rows))
      totals.set(skill, add(totals.get(skill) ?? zero(), row))
  return [...totals].map(([skill, counts]) => ({ skill, ...counts }))
}
