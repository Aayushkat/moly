import { ExternalLink, TriangleAlert } from 'lucide-react'
import { useEffect } from 'react'
import {
  canBeFreed,
  keptByMoly,
  MOLY_STORAGE,
  OTHER_STORAGE,
  type StorageKey,
  type StorageReport
} from '../../../shared/storage'
import { sizeLabel } from '../format'
import { run, useMoly } from '../store'
import { t, tAround } from '../strings/t'
import { AutoCleanupBox } from './AutoCleanupBox'
import { BoardPage, BoardSection } from './BoardPage'
import { StorageFree } from './StorageFree'

const SWATCH: Record<(typeof MOLY_STORAGE)[number], string> = {
  worktrees: 'var(--space-0)',
  chats: 'var(--space-8)',
  checkpoints: 'var(--space-9)'
}

export function BoardStorage(): React.JSX.Element {
  const report = useMoly((store) => store.storage)
  const advice = useMoly((store) => store.storageAdvice)
  const autoCleanup = useMoly((store) => store.state?.settings.autoCleanup)
  const lastCleanup = useMoly((store) => store.state?.lastCleanup ?? null)
  const freeable = canBeFreed(advice)
  useEffect(() => {
    run(window.moly.openStorage())
  }, [])
  const total = report ? keptByMoly(report.bytes) : 0
  return (
    <BoardPage lead={t('storage.lead')}>
      <section aria-label={t('storage.keptByMoly')}>
        <div className="mt-2 mb-2.5 flex items-baseline gap-2">
          <b className="text-[22px] leading-7 font-semibold tracking-tight tabular-nums">
            {report && Object.keys(report.bytes).length > 0
              ? total > 0
                ? sizeLabel(total)
                : t('storage.nothing')
              : t('storage.unmeasured')}
          </b>
          <span className="text-muted">{t('storage.keptByMoly')}</span>
          {freeable > 0 && <FreeableLine bytes={freeable} />}
          {report?.measuring && (
            <span className="text-xs text-muted">{t('storage.measuring')}</span>
          )}
        </div>
        {report?.failed && (
          <p className="mb-2 text-xs text-st-error">{t('storage.measureFailed')}</p>
        )}
        {report && total > 0 && (
          <div
            role="img"
            aria-label={t('storage.byKind')}
            className="flex h-2 gap-0.5 overflow-hidden rounded bg-fill-2"
          >
            {MOLY_STORAGE.map((key) => (
              <i
                key={key}
                className="block h-full"
                style={{
                  width: `${((report.bytes[key] ?? 0) / total) * 100}%`,
                  background: SWATCH[key]
                }}
              />
            ))}
          </div>
        )}
        <ul className="mt-2.5">
          {MOLY_STORAGE.map((key) => (
            <PlaceRow key={key} place={key} report={report} swatch={SWATCH[key]} />
          ))}
        </ul>
      </section>
      <StorageFree advice={advice} />
      {report && report.stuckDeletes.length > 0 && <StuckDeletes paths={report.stuckDeletes} />}
      {autoCleanup && <AutoCleanupBox auto={autoCleanup} last={lastCleanup} />}
      <BoardSection title={t('storage.otherTitle')}>
        <p className="mb-1 text-xs text-muted">{t('storage.otherNote')}</p>
        <ul>
          {OTHER_STORAGE.map((key) => (
            <PlaceRow key={key} place={key} report={report} />
          ))}
        </ul>
      </BoardSection>
    </BoardPage>
  )
}

function PlaceRow({
  place,
  report,
  swatch
}: {
  place: StorageKey
  report: StorageReport | null
  swatch?: string
}): React.JSX.Element {
  const bytes = report?.bytes[place]
  const kind = t(`storage.kind.${place}`)
  return (
    <li className="row -mx-2 grid min-h-[30px] grid-cols-[8px_minmax(0,1fr)_64px_80px] items-center gap-x-2.5 rounded-md px-2 text-xs">
      {swatch ? <i className="size-2 rounded-[2px]" style={{ background: swatch }} /> : <i />}
      <span className="min-w-0 truncate">
        {kind}
        {report && (
          <span className="ml-1.5 font-mono text-[11px] text-muted">
            {place === 'checkpoints' ? t('storage.appData') : report.places[place]}
          </span>
        )}
      </span>
      <span className="num text-right">
        {bytes === undefined ? '' : bytes === 0 ? t('storage.empty') : sizeLabel(bytes)}
      </span>
      <span className="text-right">
        <button
          type="button"
          className="btn btn-ghost"
          aria-label={t('storage.showTitle', { kind })}
          onClick={() => run(window.moly.showStorageFolder(place))}
        >
          {t('storage.show')}
          <ExternalLink />
        </button>
      </span>
    </li>
  )
}

// No control: the next quit or start recycles them again.
function StuckDeletes({ paths }: { paths: readonly string[] }): React.JSX.Element {
  return (
    <div role="note" className="mt-2 text-xs">
      <p className="flex items-start gap-1.5 text-muted">
        <TriangleAlert aria-hidden="true" className="mt-px size-3.5 shrink-0 text-st-wait" />
        {t('storage.stuckDeletes')}
      </p>
      <ul className="mt-1 ml-5 font-mono text-[11px]">
        {paths.map((path) => (
          <li key={path} className="truncate" title={path}>
            {path}
          </li>
        ))}
      </ul>
    </div>
  )
}

function FreeableLine({ bytes }: { bytes: number }): React.JSX.Element {
  const [before, after] = tAround('storage.canBeFreed', ['size'])
  return (
    <span className="text-muted">
      · {before}
      <span className="text-fg">{sizeLabel(bytes)}</span>
      {after}
    </span>
  )
}
