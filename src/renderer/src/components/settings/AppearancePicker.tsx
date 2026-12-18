import { Check } from 'lucide-react'
import { APPEARANCES, type ResolvedTheme, type Settings } from '../../../../shared/types'
import { run } from '../../store'
import { t } from '../../strings/t'

function Sample({ theme }: { theme: ResolvedTheme }): React.JSX.Element {
  return (
    <svg viewBox="0 7 132 82" data-theme={theme} className="theme-sample">
      <rect x="15" y="16" width="102" height="64" rx="7" fill="var(--bg)" />
      <rect x="15" y="16" width="31" height="64" rx="7" fill="var(--fill-2)" />
      <path
        d="M22 24h1m4 0h1m4 0h1"
        stroke="var(--muted)"
        strokeWidth="2.5"
        strokeLinecap="round"
      />
      <rect x="19" y="32" width="23" height="7" rx="2" fill="var(--accent)" />
      <path
        d="M22 45h14m-14 7h10M55 45h51m-51 7h38"
        stroke="var(--muted)"
        strokeWidth="3"
        opacity=".5"
        strokeLinecap="round"
      />
      <path d="M56 34h25" stroke="var(--fg)" strokeWidth="4" strokeLinecap="round" />
      <rect x="88" y="61" width="21" height="8" rx="4" fill="var(--accent)" />
    </svg>
  )
}

export function AppearancePicker({ value }: { value: Settings['appearance'] }): React.JSX.Element {
  return (
    <fieldset>
      <legend>{t('settings.appearance')}</legend>
      <div className="theme-options">
        {APPEARANCES.map((appearance) => (
          <label key={appearance}>
            <input
              type="radio"
              className="sr-only"
              name="appearance"
              value={appearance}
              checked={value === appearance}
              onChange={() => run(window.moly.updateSettings({ appearance }))}
            />
            <span className="theme-preview" aria-hidden="true">
              {appearance === 'system' ? (
                <>
                  <Sample theme="light" />
                  <Sample theme="dark" />
                </>
              ) : (
                <Sample theme={appearance} />
              )}
            </span>
            <span className="flex items-center justify-center gap-1">
              {t(`settings.${appearance}`)}
              {value === appearance && (
                <Check aria-hidden="true" className="size-3.5 text-accent-ink" />
              )}
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  )
}
