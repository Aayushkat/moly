import { useEffect, useState } from 'react'
import type { InstalledPlugin, Space } from '../../../shared/types'
import { errorMessage } from '../format'
import { t } from '../strings/t'
import { Section } from './Section'

export function PluginsEditor({ space }: { space: Space }): React.JSX.Element {
  const [installed, setInstalled] = useState<InstalledPlugin[] | null>(null)
  const [overlay, setOverlay] = useState(space.plugins)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    let active = true
    void window.moly
      .listPlugins(space.id)
      .then((plugins) => {
        if (active) setInstalled(plugins)
      })
      .catch((error: unknown) => {
        if (active) setError(errorMessage(error))
      })
    return () => {
      active = false
    }
  }, [space.id])
  const missing = [...new Set([...overlay.enabled, ...overlay.disabled])].filter(
    (id) => installed && !installed.some((plugin) => plugin.id === id)
  )
  const choose = (id: string, value: string): void =>
    setOverlay((current) => ({
      enabled: [...current.enabled.filter((item) => item !== id), ...(value === 'on' ? [id] : [])],
      disabled: [
        ...current.disabled.filter((item) => item !== id),
        ...(value === 'off' ? [id] : [])
      ]
    }))
  return (
    <Section title={t('plugins.title')} lead={t('plugins.help')}>
      {installed === null ? (
        !error && <p className="text-xs text-muted">{t('plugins.loading')}</p>
      ) : (
        <fieldset disabled={busy} className="grid w-full gap-3">
          {installed.length === 0 && <p className="text-xs text-muted">{t('plugins.empty')}</p>}
          {installed.map(({ id, enabledInBase }) => (
            <div
              key={id}
              className="flex min-h-10 items-center justify-between gap-3 border-b border-line last:border-b-0"
            >
              <span className="num text-xs">{id}</span>
              <select
                className="input w-auto"
                aria-label={id}
                value={
                  overlay.enabled.includes(id)
                    ? 'on'
                    : overlay.disabled.includes(id)
                      ? 'off'
                      : 'base'
                }
                onChange={(event) => choose(id, event.target.value)}
              >
                <option value="base">
                  {t(enabledInBase ? 'plugins.baseOn' : 'plugins.baseOff')}
                </option>
                <option value="on">{t('plugins.on')}</option>
                <option value="off">{t('plugins.off')}</option>
              </select>
            </div>
          ))}
          {missing.map((id) => (
            <div
              key={id}
              className="flex min-h-10 items-center justify-between gap-3 border-b border-line last:border-b-0"
            >
              <span className="num text-xs">{id}</span>
              <button type="button" className="btn" onClick={() => choose(id, 'base')}>
                {t('plugins.missing')}
              </button>
            </div>
          ))}
          {(installed.length > 0 ||
            space.plugins.enabled.length > 0 ||
            space.plugins.disabled.length > 0) && (
            <button
              type="button"
              className="btn justify-self-start"
              disabled={missing.length > 0}
              onClick={() => {
                setBusy(true)
                setError(null)
                void window.moly
                  .setSpacePlugins(space.id, overlay)
                  .catch((error: unknown) => setError(errorMessage(error)))
                  .finally(() => setBusy(false))
              }}
            >
              {t('plugins.save')}
            </button>
          )}
        </fieldset>
      )}
      {error && (
        <p role="alert" className="w-full truncate text-st-error" title={error}>
          {error}
        </p>
      )}
    </Section>
  )
}
