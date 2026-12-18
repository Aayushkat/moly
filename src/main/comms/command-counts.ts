import type { CommandCountRow } from '../../shared/types'
import type { DispatchOutcome } from './command-registry'
import type { SessionKind } from './session-kind'

export type CommandCounts = Omit<CommandCountRow, 'command'>

export interface CommandStatsData {
  days: Record<string, Record<string, CommandCounts>>
}

export const UNKNOWN_COMMAND = '<unknown>'

export function pruneCommandCounts(stats: CommandStatsData, today: string): CommandStatsData {
  return {
    days: Object.fromEntries(
      Object.entries(stats.days).filter(([day]) => {
        const age = (Date.parse(today) - Date.parse(day)) / 86_400_000
        return age < 90
      })
    )
  }
}

export function countCommand(
  stats: CommandStatsData,
  day: string,
  name: string,
  kind: SessionKind,
  outcome: DispatchOutcome,
  refused: boolean
): CommandStatsData {
  const rows = stats.days[day] ?? {}
  const row = Object.hasOwn(rows, name)
    ? rows[name]
    : {
        plain: 0,
        orchestrator: 0,
        planner: 0,
        checker: 0,
        errors: 0,
        refusals: 0,
        toolUnavailable: 0
      }
  return {
    days: {
      ...stats.days,
      [day]: {
        ...rows,
        [name]: {
          ...row,
          [kind]: row[kind] + 1,
          errors: row.errors + Number(outcome.kind === 'failed' && !refused),
          refusals: row.refusals + Number(refused),
          toolUnavailable: row.toolUnavailable + Number(outcome.kind === 'unavailable')
        }
      }
    }
  }
}

export function todayCommandCounts(stats: CommandStatsData, today: string): CommandCountRow[] {
  return Object.entries(stats.days[today] ?? {}).map(([command, counts]) => ({
    command,
    ...counts
  }))
}
