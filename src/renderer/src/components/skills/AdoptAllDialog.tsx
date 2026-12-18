import { useRef, useState } from 'react'
import type { SkillsTarget } from '../../../../shared/types'
import { MAX_ADOPT_MB } from '../../../../shared/numbers'
import { plural, t } from '../../strings/t'
import { useModal } from './hooks'
import {
  planAdoptAll,
  runAdoptAll,
  SKIP_REASONS,
  skippedCount,
  type AdoptReport,
  type SkipReason,
  type Skipped as SkippedReasons
} from './adopt-all'

const REASON_TEXT: Record<SkipReason, Parameters<typeof plural>[0]> = {
  link: 'skills.adoptSkipLink',
  suite: 'skills.adoptSkipSuite',
  synced: 'skills.adoptSkipSynced',
  unreadable: 'skills.adoptSkipUnreadable',
  large: 'skills.adoptSkipLarge',
  inLibrary: 'skills.adoptSkipInLibrary',
  conflict: 'skills.adoptSkipConflict'
}

function SkippedList({
  skipped,
  names
}: {
  skipped: SkippedReasons
  names: boolean
}): React.JSX.Element {
  return (
    <ul className="skills-adopt-skipped">
      {SKIP_REASONS.filter((reason) => skipped[reason].length > 0).map((reason) => (
        <li key={reason}>
          {plural(REASON_TEXT[reason], skipped[reason].length, { mb: MAX_ADOPT_MB })}
          {names && <span className="text-muted"> · {skipped[reason].join(', ')}</span>}
        </li>
      ))}
    </ul>
  )
}

export function AdoptAllDialog({
  targets,
  library,
  everywhere,
  close,
  refresh
}: {
  targets: readonly SkillsTarget[]
  library: ReadonlySet<string>
  everywhere: readonly SkillsTarget[]
  close: () => void
  refresh: () => Promise<void>
}): React.JSX.Element {
  const [plan] = useState(() => planAdoptAll(targets, library, everywhere))
  const [done, setDone] = useState<number | null>(null)
  const [report, setReport] = useState<AdoptReport | null>(null)
  const [stopping, setStopping] = useState(false)
  const cancelled = useRef(false)
  const running = done !== null && !report
  const modal = useModal(close, running)
  const total = plan.add.length
  async function start(): Promise<void> {
    setDone(0)
    const result = await window.moly
      .beginAdoptRun()
      .then(() =>
        runAdoptAll(plan, {
          adopt: (target, key) => window.moly.adoptSkill(target.id, key),
          cancelled: () => cancelled.current,
          progress: setDone
        })
      )
      .finally(() => window.moly.endAdoptRun())
    await refresh()
    setReport(result)
  }
  return (
    <dialog
      {...modal}
      className="skills-decision skills-add skills-adopt-all"
      aria-labelledby="adopt-all-title"
    >
      <h2 id="adopt-all-title" role={running ? 'status' : undefined}>
        {report
          ? plural('skills.adoptAllResultAdded', report.added.length)
          : running
            ? t(stopping ? 'skills.adoptAllStopping' : 'skills.adoptAllProgress', {
                done: (done ?? 0) + 1,
                total
              })
            : plural('skills.adoptAllTitle', total)}
      </h2>
      <div className="skills-add-body">
        {!report && !running && (
          <>
            <p>{t('skills.adoptAllBody')}</p>
            {skippedCount(plan.skipped) > 0 && (
              <>
                <p>{t('skills.adoptAllSkipping')}</p>
                <SkippedList skipped={plan.skipped} names={false} />
              </>
            )}
          </>
        )}
        {report && (
          <>
            {report.remaining > 0 && (
              <p role="status">{plural('skills.adoptAllCancelled', report.remaining)}</p>
            )}
            {report.added.length > 0 && <p className="text-muted">{report.added.join(', ')}</p>}
            {skippedCount(report.skipped) > 0 && (
              <>
                <p>{t('skills.adoptAllResultSkipped')}</p>
                <SkippedList skipped={report.skipped} names />
              </>
            )}
            {report.failed.length > 0 && (
              <>
                <p>{t('skills.adoptAllResultFailed')}</p>
                <ul className="skills-adopt-skipped" role="alert">
                  {report.failed.map((item) => (
                    <li key={item.name}>
                      <span className="skills-adopt-name">{item.name}</span> · {item.message}
                    </li>
                  ))}
                </ul>
              </>
            )}
          </>
        )}
      </div>
      <footer>
        {running ? (
          <button
            type="button"
            className="btn btn-lg"
            disabled={stopping}
            onClick={() => {
              cancelled.current = true
              setStopping(true)
            }}
          >
            {t('skillBatch.cancel')}
          </button>
        ) : (
          <>
            <button type="button" className="btn btn-lg" onClick={close}>
              {report ? t('skills.close') : t('skillBatch.cancel')}
            </button>
            {!report && (
              <button type="button" className="btn btn-lg btn-primary" onClick={() => void start()}>
                {t('skills.adoptAllConfirm', { count: total })}
              </button>
            )}
          </>
        )}
      </footer>
    </dialog>
  )
}
