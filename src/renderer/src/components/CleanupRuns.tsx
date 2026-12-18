import { ChevronDown, ChevronRight, ShieldCheck, Trash2 } from 'lucide-react'
import { useId, useState } from 'react'
import type { CleanupRun } from '../../../shared/storage'
import { formatLocalDay, sizeLabel } from '../format'
import { plural, t } from '../strings/t'

export function CleanupRuns({ runs }: { runs: CleanupRun[] }): React.JSX.Element | null {
  if (runs.length === 0) return null
  return (
    <ul className="mt-2 divide-y divide-line text-xs">
      {runs.map((run) => (
        <CleanupRunRow key={run.at} run={run} />
      ))}
    </ul>
  )
}

function CleanupRunRow({ run }: { run: CleanupRun }): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const id = useId()
  const removedCount = run.items.length + run.more
  const removed = plural('storage.auto.removed', removedCount)
  const kept = plural(
    'storage.auto.kept',
    run.kept.reduce((sum, group) => sum + group.count, 0)
  )
  const Chevron = open ? ChevronDown : ChevronRight
  return (
    <li className="min-w-0 py-1">
      <button
        type="button"
        className="row flex w-full flex-wrap items-center gap-x-3 gap-y-1 rounded px-2 py-2 text-left"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen(!open)}
      >
        <Chevron aria-hidden="true" className="size-3.5 shrink-0" />
        <span>{formatLocalDay(run.at)}</span>
        <span>
          {run.bytes > 0 || removedCount > 0
            ? t('storage.auto.freed', { size: sizeLabel(run.bytes) })
            : t('storage.auto.nothingFreed')}
        </span>
        <span className="flex items-center gap-1 text-muted">
          <Trash2 aria-hidden="true" className="size-3.5" />
          {removed}
        </span>
        <span className="flex items-center gap-1 text-muted">
          <ShieldCheck aria-hidden="true" className="size-3.5" />
          {kept}
        </span>
      </button>
      <div id={id} hidden={!open} className="space-y-3 px-7 py-2 text-muted">
        {removedCount === 0 && run.kept.length === 0 && <p>{t('storage.auto.nothingFreed')}</p>}
        {removedCount > 0 && (
          <div>
            <p className="font-medium text-fg-2">{removed}</p>
            <ul>
              {run.items.map((item, index) => (
                <li key={index} className="truncate" title={item}>
                  {item}
                </li>
              ))}
              {run.more > 0 && <li>{plural('storage.auto.more', run.more)}</li>}
            </ul>
          </div>
        )}
        {run.kept.map((group) => (
          <div key={`${group.kind}-${group.reason}`}>
            <p className="font-medium text-fg-2">
              {t('storage.auto.keptGroup', {
                items: plural(`storage.auto.items.${group.kind}`, group.count),
                reason: t(`storage.auto.reason.${group.reason}`, { days: run.ageDays })
              })}
            </p>
            <ul>
              {group.labels.map((label, index) => (
                <li key={index} className="truncate" title={label}>
                  {label}
                </li>
              ))}
              {group.count > group.labels.length && (
                <li>{plural('storage.auto.more', group.count - group.labels.length)}</li>
              )}
            </ul>
          </div>
        ))}
      </div>
    </li>
  )
}
