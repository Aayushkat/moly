import {
  UPDATABLE_AGENTS,
  type CliCheck,
  type CliUpdate,
  type CliUpdateStatus,
  type UpdatableAgent
} from '../../shared/types'
import { dayDateTime } from './format'
import type { GlyphState } from './glyphs'
import { t } from './strings/t'

const REASON_MAX = 120

export interface CliUpdateOutcome {
  // A failure carries the error glyph beside its text, so it reads without colour.
  glyph: GlyphState | null
  text: string
}

export interface CliUpdateLine {
  agent: UpdatableAgent
  name: string
  versions: string
  outcome: CliUpdateOutcome
}

export interface CliUpdatesView {
  lines: CliUpdateLine[]
  checking: boolean
}

export function cliUpdatesView(
  status: CliUpdateStatus,
  check: Pick<CliCheck, 'current' | 'readErrors'> | null
): CliUpdatesView {
  return {
    lines: UPDATABLE_AGENTS.map((agent) => ({
      agent,
      name: t(`accountsPage.vendor.${agent}`),
      versions: t('settings.cliUpdates.versions', {
        installed: installedOf(agent, check),
        latest: status.updates[agent].latest ?? t('settings.cliUpdates.notChecked')
      }),
      outcome: outcomeOf(status.updates[agent], status.running.includes(agent))
    })),
    checking: status.running.length > 0
  }
}

function installedOf(
  agent: UpdatableAgent,
  check: Pick<CliCheck, 'current' | 'readErrors'> | null
): string {
  const version = check?.current[agent]
  if (version) return version
  return t(
    check?.readErrors[agent] ? 'settings.cliUpdates.unreadable' : 'settings.cliUpdates.notFound'
  )
}

function outcomeOf({ updatedAt, failure }: CliUpdate, running: boolean): CliUpdateOutcome {
  if (running) return { glyph: 'running', text: t('settings.cliUpdates.checking') }
  if (failure) {
    return {
      glyph: 'error',
      text: t('settings.cliUpdates.failed', { reason: oneLine(failure.reason) })
    }
  }
  return {
    glyph: null,
    text: updatedAt
      ? t('settings.cliUpdates.updated', { time: dayDateTime(updatedAt) })
      : t('settings.cliUpdates.neverUpdated')
  }
}

// An npm or brew error can run to many lines; the row shows the first and cuts it at REASON_MAX.
function oneLine(reason: string): string {
  const first = reason.trim().split(/\r?\n/, 1)[0]?.trim() ?? ''
  return first.length > REASON_MAX ? `${first.slice(0, REASON_MAX - 1).trimEnd()}…` : first
}
