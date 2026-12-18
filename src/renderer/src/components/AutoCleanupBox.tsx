import {
  CLEANUP_AGES,
  FREE_KINDS,
  type AutoCleanup,
  type CleanupRun,
  type FreeKind
} from '../../../shared/storage'
import { run } from '../store'
import { t } from '../strings/t'
import { BoardSection } from './BoardPage'
import { CleanupRuns } from './CleanupRuns'

export function AutoCleanupBox({
  auto,
  runs
}: {
  auto: AutoCleanup
  runs: CleanupRun[]
}): React.JSX.Element {
  const save = (patch: Partial<AutoCleanup>): void =>
    run(window.moly.updateSettings({ autoCleanup: { ...auto, ...patch } }))
  const toggleKind = (kind: FreeKind): void =>
    save({
      kinds: auto.kinds.includes(kind)
        ? auto.kinds.filter((one) => one !== kind)
        : [...auto.kinds, kind]
    })
  return (
    <BoardSection title={t('storage.auto.title')}>
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 rounded-md border border-line px-3.5 py-3">
        <b className="font-medium">{t('storage.auto.label')}</b>
        <button
          type="button"
          role="switch"
          className="toggle row-span-2"
          aria-label={t('storage.auto.title')}
          aria-checked={auto.on}
          onClick={() => save({ on: !auto.on })}
        />
        <p className="text-xs text-muted">
          {auto.on ? t('storage.auto.on') : t('storage.auto.off')}
        </p>
        {auto.on && (
          <div className="col-span-2 mt-2 flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-fg-2">
            <label className="flex items-center gap-1.5">
              {t('storage.auto.age')}
              <select
                className="input h-[22px] w-auto text-xs"
                value={auto.ageDays}
                onChange={(event) =>
                  save({
                    ageDays:
                      CLEANUP_AGES.find((age) => String(age) === event.target.value) ?? auto.ageDays
                  })
                }
              >
                {CLEANUP_AGES.map((age) => (
                  <option key={age} value={age}>
                    {t('storage.auto.days', { days: age })}
                  </option>
                ))}
              </select>
            </label>
            {FREE_KINDS.map((kind) => (
              <label key={kind} className="flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={auto.kinds.includes(kind)}
                  onChange={() => toggleKind(kind)}
                />
                {t(`storage.auto.kind.${kind}`)}
              </label>
            ))}
          </div>
        )}
      </div>
      <CleanupRuns runs={runs} />
    </BoardSection>
  )
}
