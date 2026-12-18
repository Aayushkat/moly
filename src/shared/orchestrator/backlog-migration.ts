import { reduceWithArchive } from './reducer'
import type {
  OrchestratorEvent,
  OrchestratorSettings,
  OrchestratorState,
  WorkSource
} from './state'

export interface BacklogItem {
  id: string
  title: string
  details: string
  ready: boolean
}

// What a file written while the backlog existed holds.
export type BacklogFile = Omit<OrchestratorState, 'settings'> & {
  backlog: BacklogItem[]
  settings: Omit<OrchestratorSettings, 'takesWorkFrom'> & {
    takesWorkFrom: WorkSource | 'whole-backlog'
  }
}

// Items already taken as goals stay with their goals. Ready items become goals unless the mode
// took only what the author gives, which never took them; the rest, and a mode that took the
// whole backlog, are told once in the log. The result holds no backlog, so a
// file saved from it is never migrated again. The events the log had no room for are returned
// to be archived.
export function withoutBacklog(
  file: BacklogFile,
  at: string
): { state: OrchestratorState; dropped: OrchestratorEvent[] } {
  const { backlog, settings, ...rest } = file
  const taken = new Set(
    file.goals.flatMap(({ source }) => (source.kind === 'backlog' ? [source.itemId] : []))
  )
  const open = backlog.filter(({ id }) => !taken.has(id))
  const takesReady = settings.takesWorkFrom !== 'only-given'
  const goals = open.filter(({ ready }) => ready && takesReady)
  const left = open.filter((item) => !goals.includes(item))
  const modeSwitched = settings.takesWorkFrom === 'whole-backlog'
  const events: OrchestratorEvent[] = [
    ...goals.map((item): OrchestratorEvent => ({
      type: 'goal-added',
      at,
      goal: {
        id: `backlog-${item.id}`,
        text: item.details ? `${item.title}\n\n${item.details}` : item.title,
        source: { kind: 'words' },
        urgent: false
      }
    })),
    ...(left.length > 0 || modeSwitched
      ? [
          {
            type: 'backlog-retired' as const,
            at,
            items: left.map(({ title, details }) => ({ title, details })),
            modeSwitched
          }
        ]
      : [])
  ]
  const state: OrchestratorState = {
    ...rest,
    settings: {
      ...settings,
      takesWorkFrom:
        settings.takesWorkFrom === 'whole-backlog' ? 'only-given' : settings.takesWorkFrom
    }
  }
  const dropped: OrchestratorEvent[] = []
  const migrated = events.reduce((current, event) => {
    const next = reduceWithArchive(current, event)
    dropped.push(...next.dropped)
    return next.state
  }, state)
  return { state: migrated, dropped }
}
