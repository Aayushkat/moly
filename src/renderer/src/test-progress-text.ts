import type { LiveStage, LiveTestRun } from '../../shared/orchestrator/test-progress'
import { durationLabel, minutesLabel } from './format'
import { plural, t } from './strings/t'

const SHOWN_FAILURES = 3

// Rounded up, so the last seconds never read "0s left".
function leftLabel(ms: number): string {
  const seconds = Math.max(1, Math.ceil(ms / 1000))
  return seconds < 60 ? t('age.seconds', { count: seconds }) : minutesLabel(Math.ceil(seconds / 60))
}

// "312 of ~340 passed · 2 failed", or the stage's name when its tool's output cannot be counted.
function stageText({ name, counts, total, totalApprox }: LiveStage): string[] {
  if (!counts) return [t(`orchestrator.testStage.${name}`)]
  const passed = counts.passed
  return [
    total === null
      ? t('orchestrator.testProgress.passed', { passed })
      : t(
          totalApprox
            ? 'orchestrator.testProgress.passedOfAbout'
            : 'orchestrator.testProgress.passedOf',
          { passed, total }
        ),
    ...(counts.failed > 0 ? [t('orchestrator.testProgress.failed', { failed: counts.failed })] : [])
  ]
}

// "312 of ~340 passed · 92% · ~20s left"; a first run, with nothing to measure against, tells its
// time so far instead. Null until a stage started.
export function liveRunText(run: LiveTestRun): string | null {
  const stage =
    run.stages.find(({ status }) => status === 'running') ??
    run.stages.findLast(({ status }) => status === 'done')
  if (!stage) return null
  const { mode, percent, leftMs } = run
  const elapsedMs = run.stages.reduce((sum, { elapsedMs }) => sum + elapsedMs, 0)
  const measured =
    mode === 'first-run' || percent === null
      ? [t('orchestrator.testProgress.soFar', { time: durationLabel(elapsedMs / 1000) })]
      : [
          t(
            mode === 'counts'
              ? 'orchestrator.testProgress.percent'
              : 'orchestrator.testProgress.aboutPercent',
            { percent }
          ),
          ...(leftMs === null
            ? []
            : [t('orchestrator.testProgress.left', { time: leftLabel(leftMs) })])
        ]
  return [...stageText(stage), ...measured].join(' · ')
}

// The first failed tests by name, then how many more failed; none when no test was named, as the
// count is already on the line.
export function failedTestLines(names: readonly string[], failed: number): string[] {
  const shown = names.slice(0, SHOWN_FAILURES)
  const more = Math.max(failed, names.length) - shown.length
  return shown.length > 0 && more > 0
    ? [...shown, plural('orchestrator.testProgress.moreFailed', more)]
    : shown
}
