import { useState } from 'react'
import type { OrchestratorState } from '../../../shared/orchestrator/state'
import { errorMessage } from '../format'
import type { GlyphState } from '../glyphs'
import {
  allTestsRow,
  type AllTestsRow as Row,
  type LiveRow,
  type ShortList
} from '../orchestrator-all-tests-view'
import { useMoly } from '../store'
import { t } from '../strings/t'
import { StatusGlyph } from './StatusGlyph'

const GLYPHS: Record<Row['result'], GlyphState> = {
  running: 'running',
  green: 'done',
  'nothing-to-run': 'idle',
  red: 'error',
  'not-run': 'error',
  stopped: 'idle'
}

// How the project's whole suite did on main the last time it ran, or that it is running now.
export function AllTestsRow({
  orchestrator
}: {
  orchestrator: OrchestratorState
}): React.JSX.Element | null {
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState<string | null>(null)
  const live = useMoly((store) => store.testProgress.fullRuns[orchestrator.projectId])
  const row = allTestsRow(orchestrator, live, new Date())
  if (!row) return null
  const progress = row.result === 'running' ? row.live : null
  const failing = (progress?.failed ?? 0) > 0
  const red = row.result === 'red' || row.result === 'not-run'
  const act = (call: () => Promise<void>): void => {
    setBusy(true)
    setFailure(null)
    call()
      .catch((error: unknown) => setFailure(errorMessage(error)))
      .finally(() => setBusy(false))
  }
  const runAgain = (): void => act(() => window.moly.runAllTestsAgain(orchestrator.projectId))
  const stop = (): void => act(() => window.moly.stopAllTests(orchestrator.projectId))
  return (
    <section
      aria-label={t('orchestrator.allTests.label')}
      className={`mb-1 rounded-md px-2.5 py-[7px] text-xs ${red || failing ? 'border border-st-error/40 bg-st-error/10' : 'bg-bg-well'}`}
    >
      <div className="flex min-h-[22px] items-center gap-2">
        <StatusGlyph state={progress?.glyph ?? GLYPHS[row.result]} />
        {progress ? (
          <span className="min-w-0 flex-1 break-words text-fg-2">
            <b className="font-semibold text-fg">{progress.headline}</b> · {progress.aside}
          </span>
        ) : (
          <span className={`min-w-0 flex-1 break-words ${red ? 'font-medium' : 'text-fg-2'}`}>
            {row.line}
          </span>
        )}
        {row.result === 'running' && (
          <button
            type="button"
            className="btn h-[22px] shrink-0 px-2"
            disabled={busy}
            onClick={stop}
          >
            {t(busy ? 'orchestrator.allTests.stopping' : 'orchestrator.allTests.stop')}
          </button>
        )}
        {(red || row.result === 'stopped') && (
          <button
            type="button"
            className="btn h-[22px] shrink-0 px-2"
            disabled={busy}
            onClick={runAgain}
          >
            {t(busy ? 'orchestrator.allTests.starting' : 'orchestrator.allTests.runAgain')}
          </button>
        )}
      </div>
      {progress && <Progress live={progress} />}
      {(row.result === 'red' || row.result === 'not-run') && (
        <div className="grid gap-2 pt-1.5 pb-0.5 pl-[22px]">
          {row.result === 'red' ? (
            <Names title={t('orchestrator.allTests.failedTests')} list={row.failed} mono />
          ) : (
            <p className="break-words whitespace-pre-line text-fg-2">{row.why}</p>
          )}
          {row.mergedSince.shown.length > 0 ? (
            <Names title={t('orchestrator.allTests.mergedSince')} list={row.mergedSince} />
          ) : (
            <p className="text-muted">{t('orchestrator.allTests.noneMerged')}</p>
          )}
        </div>
      )}
      {failure && (
        <p role="alert" className="pt-1 pl-[22px] text-st-error">
          {failure}
        </p>
      )}
    </section>
  )
}

// Failed parts of the bar are striped and a time-only bar is dashed, so neither reads by colour alone.
const BAR_PART = {
  ok: 'bg-st-done',
  failed: 'test-bar-failed min-w-1.5',
  time: 'test-bar-time'
} as const

function Progress({ live }: { live: LiveRow }): React.JSX.Element {
  return (
    <div className="grid gap-1 pt-1.5 pb-0.5 pl-[22px]">
      {live.bar.length > 0 && (
        <div
          role="progressbar"
          aria-label={t('orchestrator.allTests.progress.bar')}
          aria-valuenow={live.percent ?? undefined}
          aria-valuetext={live.headline}
          className="flex h-1.5 overflow-hidden rounded-[3px] bg-fill-2"
        >
          {live.bar.map(({ kind, percent }) => (
            <span key={kind} className={BAR_PART[kind]} style={{ width: `${percent}%` }} />
          ))}
        </div>
      )}
      <ul className="grid grid-cols-[14px_74px_minmax(0,1fr)] items-center gap-x-1.5 gap-y-[3px]">
        {live.stages.map(({ glyph, name, text }, index) => (
          <li key={`${index}-${name}`} className="contents">
            <StatusGlyph state={glyph} />
            <span className="truncate text-fg">{name}</span>
            <span className="break-words text-muted tabular-nums">{text}</span>
          </li>
        ))}
      </ul>
      {live.failedSoFar.shown.length > 0 && <FailedSoFar list={live.failedSoFar} />}
    </div>
  )
}

// Read while the run goes on: each name keeps to one line, whole in its tooltip.
function FailedSoFar({ list }: { list: ShortList }): React.JSX.Element {
  const title = t('orchestrator.allTests.progress.failedSoFar')
  return (
    <div>
      <h4 className="mb-0.5 flex items-center gap-1.5 font-semibold text-fg">
        <StatusGlyph state="error" />
        {title}
      </h4>
      <ul aria-label={title} className="grid grid-cols-[minmax(0,1fr)] gap-1 text-fg-2">
        {list.shown.map((name, index) => (
          <li key={`${index}-${name}`} className="num truncate text-[11px]" title={name}>
            {name}
          </li>
        ))}
        {list.more > 0 && (
          <li className="text-muted">{t('orchestrator.allTests.more', { count: list.more })}</li>
        )}
      </ul>
    </div>
  )
}

function Names({
  title,
  list,
  mono = false
}: {
  title: string
  list: ShortList
  mono?: boolean
}): React.JSX.Element {
  return (
    <div>
      <h4 className="mb-0.5 text-[11px] font-semibold text-muted">{title}</h4>
      <ul aria-label={title} className="grid grid-cols-[minmax(0,1fr)] gap-1 text-fg-2">
        {list.shown.map((name, index) => (
          <li
            key={`${index}-${name}`}
            className={mono ? 'num text-[11px] break-all' : 'break-words'}
          >
            {name}
          </li>
        ))}
        {list.more > 0 && (
          <li className="text-muted">{t('orchestrator.allTests.more', { count: list.more })}</li>
        )}
      </ul>
    </div>
  )
}
