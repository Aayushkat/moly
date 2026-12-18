import { Info, X } from 'lucide-react'
import { updatedCli } from '../../../shared/cli-versions'
import type { AppState } from '../../../shared/types'
import { openSettings, run, useMoly } from '../store'
import { t } from '../strings/t'
import { StatusGlyph } from './StatusGlyph'

export function CliUpdateBanner({ state }: { state: AppState }): React.JSX.Element | null {
  const check = useMoly((store) => store.cliCheck)
  if (!check) return null
  const updated = updatedCli(check.current, check.verified, state.settings.cliNoticeClosed)
  if (!updated) return null
  const { claude, codex } = check.current
  return (
    <div
      role="status"
      className="flex h-10 flex-none items-center gap-2 border-b border-line bg-bg-well pr-3 pl-6 text-xs text-fg-2"
    >
      <Info className="lucide size-3.5 flex-none" />
      <span className="min-w-0 truncate">{t(`cliBanner.${updated}`)}</span>
      <span className="ml-auto flex flex-none items-center gap-2">
        {check.state === 'running' ? (
          <span className="flex items-center gap-1.5 text-muted">
            <StatusGlyph state="running" />
            {t('selfcheck.checking')}
          </span>
        ) : check.results.some(({ ok }) => !ok) ? (
          <button type="button" className="btn" onClick={() => openSettings('about')}>
            {t('cliBanner.failed')}
          </button>
        ) : (
          <button type="button" className="btn" onClick={() => run(window.moly.runSelfCheck())}>
            {t('cliBanner.check')}
          </button>
        )}
        <button
          type="button"
          className="icon-btn"
          aria-label={t('common.close')}
          title={t('common.close')}
          onClick={() => run(window.moly.updateSettings({ cliNoticeClosed: { claude, codex } }))}
        >
          <X />
        </button>
      </span>
    </div>
  )
}
