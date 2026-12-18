import { backgroundCounts, isWaiting, type SpawnedHelper } from './background-count'
import { sessionWorking, isStoppable, kindLabelOf } from '../../shared/background'
import type { BackgroundItem, Session } from '../../shared/types'
import { contextOf, isDone } from './board-model'
import { durationLabel, tokensLabel } from './format'
import { sessionGlyph, type GlyphState } from './glyphs'
import { plural, t } from './strings/t'

// Reported tokens and tool uses (Claude tasks), else a helper's context fill (Codex helpers).
// The figure is set in mono, the words beside it in the text face.
export type RowUsage = { tokens: string; toolUses: string } | { context: string }

export interface BackgroundRow {
  id: string
  name: string
  kindLabel: string
  glyph: GlyphState
  usage: RowUsage | null
  duration: string | null
  canStop: boolean
  openable: boolean
  progress: string | null
}

export interface BackgroundSummary {
  glyph: GlyphState
  parts: string[]
}

function usageOf(item: BackgroundItem): RowUsage | null {
  const { usage } = item
  if (usage) {
    return {
      tokens: tokensLabel(usage.totalTokens),
      toolUses: plural('background.toolUses', usage.toolUses)
    }
  }
  const context = contextOf(item)
  return context === null
    ? null
    : { context: t('header.percent', { percent: Math.round(context * 100) }) }
}

// What the agent last reported doing; a description equal to the task's name tells nothing new.
function progressOf({ name, progress }: BackgroundItem): string | null {
  if (progress?.summary) return progress.summary
  if (progress?.description && progress.description !== name) return progress.description
  return progress?.lastToolName ? t('background.lastTool', { tool: progress.lastToolName }) : null
}

// The duration the agent reports, else the time main watched it run; work known only from a
// replay has neither.
function durationMsOf({ usage, startedAt }: BackgroundItem, now: Date): number | null {
  if (usage) return usage.durationMs
  if (!startedAt) return null
  return now.getTime() - Date.parse(startedAt)
}

export function backgroundRow(
  item: BackgroundItem,
  now: Date,
  waiting: ReadonlySet<string>
): BackgroundRow {
  const duration = durationMsOf(item, now)
  return {
    id: item.id,
    name: item.name,
    kindLabel: kindLabelOf(item),
    glyph: isWaiting(item, waiting) ? 'waiting' : item.state === 'paused' ? 'paused' : 'running',
    usage: usageOf(item),
    duration: duration === null ? null : durationLabel(Math.max(0, duration) / 1000),
    canStop: isStoppable(item),
    openable: item.kind === 'task' && (Boolean(item.command) || item.hasOutput === true),
    progress: progressOf(item)
  }
}

export function backgroundSummary(
  items: BackgroundItem[],
  waiting: ReadonlySet<string>,
  helpers: SpawnedHelper[]
): BackgroundSummary {
  const { asking, sessions, tasks } = backgroundCounts(items, waiting, helpers)
  const parts: string[] = []
  if (asking > 0) parts.push(t('background.waiting', { count: asking }))
  const counts = [
    ...(sessions > 0 ? [plural('background.sessionCount', sessions)] : []),
    ...(tasks > 0 ? [plural('background.taskCount', tasks)] : [])
  ]
  const last = counts.pop()
  parts.push(...counts)
  if (last) parts.push(t('background.countRunning', { counts: last }))
  return { glyph: asking > 0 ? 'waiting' : sessions + tasks > 0 ? 'running' : 'idle', parts }
}

export function spawnedRow(
  { session, label, needsYou }: SpawnedHelper,
  now: Date
): {
  id: string
  name: string
  agent: Session['agent']
  glyph: GlyphState
  tokens: string | null
  duration: string
  canStop: boolean
} {
  const { status, pausedUntil } = session
  const end = status === 'running' ? now.getTime() : Date.parse(session.lastActiveAt)
  return {
    id: session.id,
    name: label,
    agent: session.agent,
    glyph: sessionGlyph({ status, paused: pausedUntil !== null, needsYou, done: isDone(session) }),
    tokens: session.context ? tokensLabel(session.context.used) : null,
    duration: durationLabel(Math.max(0, end - Date.parse(session.createdAt)) / 1000),
    canStop: sessionWorking(session)
  }
}

const OUTPUT_LINES = 12

export function lastLines(output: string): string {
  return output.trimEnd().split('\n').slice(-OUTPUT_LINES).join('\n')
}
