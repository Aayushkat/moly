import { mergedSinceGreen } from '../../shared/orchestrator/full-run'
import type { OrchestratorState } from '../../shared/orchestrator/state'
import {
  failedCount,
  type LiveStage,
  type LiveTestRun
} from '../../shared/orchestrator/test-progress'
import { countLabel, durationLabel, messageTimeLabel, roughDurationLabel } from './format'
import type { GlyphState } from './glyphs'
import { plural, t } from './strings/t'

// A red run can name hundreds of tests; the row shows the first few and counts the rest.
const SHOWN_MAX = 5

export interface ShortList {
  shown: string[]
  more: number
}

// ok and failed are shares of the counted tests; time is the run against the last run's time.
export interface BarPart {
  kind: 'ok' | 'failed' | 'time'
  percent: number
}

export interface StageLine {
  glyph: GlyphState
  name: string
  text: string
}

// A running full run as Moly reads it from the output.
export interface LiveRow {
  // The failed glyph once a test failed, while the run goes on.
  glyph: GlyphState
  // null on a first run, which has nothing to measure against.
  percent: number | null
  headline: string
  aside: string
  // Empty on a first run.
  bar: BarPart[]
  stages: StageLine[]
  failed: number
  failedSoFar: ShortList
}

export type AllTestsRow =
  | { result: 'running'; line: string; live: LiveRow | null }
  | { result: 'stopped' | 'green' | 'nothing-to-run'; line: string }
  | { result: 'red'; line: string; failed: ShortList; mergedSince: ShortList }
  // The run could not run: why, in place of failed tests.
  | { result: 'not-run'; line: string; why: string; mergedSince: ShortList }

function shortList(items: readonly string[]): ShortList {
  return { shown: items.slice(0, SHOWN_MAX), more: Math.max(0, items.length - SHOWN_MAX) }
}

function inLine(items: readonly string[]): string {
  const { shown, more } = shortList(items)
  const names = shown.join(', ')
  return more ? `${names} ${t('orchestrator.allTests.more', { count: more })}` : names
}

function countsText(stage: LiveStage): string | null {
  const { counts, status, total, totalApprox } = stage
  if (!counts) return null
  const passed = countLabel(counts.passed)
  const failed = t('orchestrator.allTests.progress.failed', { failed: countLabel(counts.failed) })
  if (status === 'done') {
    const time = durationLabel(stage.elapsedMs / 1000)
    const done = t('orchestrator.allTests.progress.passed', { passed })
    return (counts.failed ? [done, failed, time] : [done, time]).join(' · ')
  }
  if (total === null)
    return [
      t('orchestrator.allTests.progress.passed', { passed }),
      failed,
      t('orchestrator.allTests.progress.totalUnknown')
    ].join(' · ')
  const of = t(
    totalApprox
      ? 'orchestrator.allTests.progress.passedOfApprox'
      : 'orchestrator.allTests.progress.passedOf',
    { passed, total: countLabel(total) }
  )
  return [of, failed].join(' · ')
}

// A stage measured by time alone: a build, or a tool Moly cannot read.
function timeText(stage: LiveStage): string {
  if (stage.status === 'done')
    return [t('orchestrator.allTests.progress.done'), durationLabel(stage.elapsedMs / 1000)].join(
      ' · '
    )
  const running = t('orchestrator.allTests.progress.running', {
    time: roughDurationLabel(stage.elapsedMs / 1000)
  })
  // Past the last run's time, what it took is no longer known from the time left.
  if (stage.mode !== 'time' || !stage.leftMs) return running
  const took = roughDurationLabel((stage.elapsedMs + stage.leftMs) / 1000)
  return [running, t('orchestrator.allTests.progress.lastTook', { time: took })].join(' · ')
}

function stageLine(stage: LiveStage, before: LiveStage | undefined, command: string): StageLine {
  const name = stage.name === 'command' ? command : t(`orchestrator.testStage.${stage.name}`)
  if (stage.status === 'waiting')
    return {
      glyph: 'queued',
      name,
      text:
        before?.status === 'waiting'
          ? t(`orchestrator.testStage.after.${before.name}`)
          : t('orchestrator.allTests.progress.next')
    }
  const failed = (stage.counts?.failed ?? 0) > 0
  const glyph = stage.status === 'running' ? 'running' : failed ? 'error' : 'done'
  return { glyph, name, text: countsText(stage) ?? timeText(stage) }
}

// Failures always get a striped part, kept visible however small it is.
function bar(run: LiveTestRun, percent: number, failed: number): BarPart[] {
  if (run.mode === 'time') {
    const time: BarPart = { kind: 'time', percent }
    // Time alone tells no share of failures; the part only marks that there are some.
    return failed ? [time, { kind: 'failed', percent: 0 }] : [time]
  }
  const doneTests = run.stages.reduce(
    (sum, { counts }) => sum + (counts ? counts.passed + counts.failed : 0),
    0
  )
  // The bar weighs stages by time, so failures take their share of the counted part of it.
  const failedPercent = doneTests ? (percent * Math.min(failed, doneTests)) / doneTests : 0
  const ok: BarPart = { kind: 'ok', percent: percent - failedPercent }
  return failed ? [ok, { kind: 'failed', percent: failedPercent }] : [ok]
}

function liveRow(run: LiveTestRun, command: string): LiveRow {
  const failed = failedCount(run)
  const { percent, leftMs } = run
  const first = percent === null || run.mode === 'first-run'
  const headline = first
    ? t('orchestrator.allTests.progress.firstRun')
    : run.mode === 'time'
      ? t('orchestrator.allTests.progress.about', { percent })
      : t('orchestrator.allTests.progress.percent', { percent })
  const elapsed = run.stages.reduce((sum, { elapsedMs }) => sum + elapsedMs, 0)
  const aside = first
    ? t('orchestrator.allTests.progress.soFar', { time: roughDurationLabel(elapsed / 1000) })
    : run.mode === 'time'
      ? t('orchestrator.allTests.progress.byLastRun')
      : leftMs
        ? t('orchestrator.allTests.progress.left', { time: roughDurationLabel(leftMs / 1000) })
        : t('orchestrator.allTests.progress.almostDone')
  const failedSoFar = plural('orchestrator.allTests.progress.failedSoFarCount', failed, {
    count: countLabel(failed)
  })
  return {
    glyph: failed ? 'error' : 'running',
    percent: first ? null : percent,
    headline: failed ? `${headline} · ${failedSoFar}` : headline,
    aside,
    bar: first ? [] : bar(run, percent, failed),
    stages: run.stages.map((stage, i) => stageLine(stage, run.stages[i - 1], command)),
    failed,
    failedSoFar: shortList(run.failedTests)
  }
}

// The All tests row of the Tasks panel; null while full runs are off or none has run yet. live is
// the running run's progress, while Moly has read some of it.
export function allTestsRow(
  state: OrchestratorState,
  live: LiveTestRun | undefined,
  now: Date
): AllTestsRow | null {
  const { running, last, mergedSinceRun, stopped } = state.fullRun
  if (running) {
    const command = state.settings.fullRunCommand ?? t('orchestrator.testStage.command')
    return {
      result: 'running',
      line: t('orchestrator.allTests.running'),
      live: live ? liveRow(live, command) : null
    }
  }
  if (state.settings.runAllTests === 'off') return null
  if (stopped) return { result: 'stopped', line: t('orchestrator.allTests.stopped') }
  if (!last) return null
  if (last.result === 'nothing-to-run')
    return { result: 'nothing-to-run', line: t('orchestrator.allTests.nothingToRun') }
  const time = messageTimeLabel(last.at, now)
  if (last.result === 'green') {
    const parts = [t('orchestrator.allTests.passed', { time })]
    if (mergedSinceRun.length)
      parts.push(plural('orchestrator.allTests.since', mergedSinceRun.length))
    if (last.flaky) parts.push(t('orchestrator.allTests.flaky', { tests: inLine(last.flaky) }))
    return { result: 'green', line: parts.join(' · ') }
  }
  const mergedSince = shortList(mergedSinceGreen(state).map(({ title }) => title))
  if (last.notRun)
    return {
      result: 'not-run',
      line: t('orchestrator.allTests.notRun', { time }),
      why: last.failed.join('\n'),
      mergedSince
    }
  return {
    result: 'red',
    line: t('orchestrator.allTests.failed', { time }),
    failed: shortList(last.failed),
    mergedSince
  }
}
