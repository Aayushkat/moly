import { useEffect, useRef, useState } from 'react'
import { platformSupport } from '../../../shared/platform-support'
import type { AppState, Space, StrictProbe } from '../../../shared/types'
import { errorMessage } from '../format'
import { currentPlatform } from '../platform'
import { run } from '../store'
import { t } from '../strings/t'
import { RowGroup } from './SettingRows'
import { presetResult } from './skills/view-model'
import { useAction, useLoaded } from './skills/hooks'

type StartFrom = 'base' | 'empty'

function ProbeResults({
  probe,
  links
}: {
  probe: StrictProbe
  links: string[]
}): React.JSX.Element {
  const share = (hint: string): void =>
    run(
      window.moly.updateSettings({
        strictHomeLinks: links.includes(hint) ? links : [...links, hint]
      })
    )
  const clean = probe.missingTools.length === 0 && probe.skipped.length === 0
  return (
    <ul
      className="grid w-full gap-1.5 text-xs text-muted"
      aria-label={t('spaceIsolation.strictToggle')}
    >
      {clean && <li>{t('spaceIsolation.probeClean')}</li>}
      {probe.missingTools.map(({ bin, hint }) => (
        <li key={bin} className="flex items-center justify-between gap-3">
          <span>{t('spaceIsolation.missingTool', { bin })}</span>
          {hint === null ? (
            <span>{t('spaceIsolation.noHint')}</span>
          ) : (
            <button type="button" className="btn" onClick={() => share(hint)}>
              {t('spaceIsolation.share', { hint })}
            </button>
          )}
        </li>
      ))}
      {probe.skipped.map(({ rel, reason }) => (
        <li key={rel}>
          {t('spaceIsolation.skippedLink', { rel, reason: t(`spaceIsolation.skipped.${reason}`) })}
        </li>
      ))}
      {probe.notes.map((note) => (
        <li key={note}>{note}</li>
      ))}
    </ul>
  )
}

export function SpaceIsolationSection({
  state,
  space
}: {
  state: AppState
  space: Space
}): React.JSX.Element {
  const loadedPresets = useLoaded(
    async () => (space.ownConfigDir === null ? (await window.moly.readSkills()).presets : []),
    [space.id, space.ownConfigDir],
    'presets.failed'
  )
  const presets = loadedPresets.value ?? []
  const [presetId, setPresetId] = useState('')
  const strict = useAction()
  const config = useAction()
  const { setError: setStrictError } = strict
  const problem = strict.error ?? config.error
  const [notice, setNotice] = useState<string | null>(null)
  const links = state.settings.strictHomeLinks
  const [probe, setProbe] = useState<StrictProbe | null>(null)
  const [from, setFrom] = useState<StartFrom>('base')
  const probedKey = useRef<string | null>(null)
  const strictHome = platformSupport(currentPlatform()).strictHome

  const linksKey = links.join('\n')
  useEffect(() => {
    if (!space.strictMode || !strictHome) {
      probedKey.current = null
      return
    }
    const key = `${space.id}\n${linksKey}`
    if (probedKey.current === key) return
    probedKey.current = key
    void window.moly
      .probeStrictHome(space.id)
      .then((result) => {
        if (probedKey.current === key) setProbe(result)
      })
      .catch((error: unknown) => {
        if (probedKey.current === key) setStrictError(errorMessage(error))
      })
  }, [space.strictMode, space.id, linksKey, setStrictError, strictHome])

  const toggleStrict = (): Promise<void> =>
    strict.run(async () => {
      const result = await window.moly.setStrictMode(space.id, !space.strictMode)
      probedKey.current = result.probe === null ? null : `${space.id}\n${linksKey}`
      setProbe(result.probe)
    }, 'spaceIsolation.failed')

  const chooseConfig = (own: boolean): Promise<void> =>
    config.run(async () => {
      const startPreset = own && space.ownConfigDir === null && presetId
      const { notes } = await window.moly.setConfigMode(
        space.id,
        own ? { mode: 'own', from } : { mode: 'shared' }
      )
      setNotice(notes.join('\n') || null)
      if (startPreset) {
        try {
          const data = await window.moly.readSkills()
          const targets =
            data.scopes.find(
              (entry) => entry.scope.kind === 'space' && entry.scope.spaceId === space.id
            )?.targets ?? []
          const result = await window.moly.applySkillPreset(
            presetId,
            targets.map((target) => target.id),
            true
          )
          setNotice([...notes, presetResult(result)].join('\n'))
        } catch (error) {
          throw new Error(t('presets.startFailed', { detail: errorMessage(error) }), {
            cause: error
          })
        }
      }
    }, 'spaceIsolation.failed')

  const own = space.configMode === 'own'
  return (
    <RowGroup title={t('spaceIsolation.title')} lead={t('spaceIsolation.lead')}>
      <div className="grid w-full gap-1 px-3.5 py-2.5">
        {strictHome ? (
          <>
            <div className="flex min-h-7 w-full items-center justify-between gap-2.5 text-[13px] font-medium">
              <span>{t('spaceIsolation.strictToggle')}</span>
              <button
                type="button"
                role="switch"
                className="toggle"
                aria-label={t('spaceIsolation.strictToggle')}
                aria-checked={space.strictMode}
                onClick={() => void toggleStrict()}
              />
            </div>
            <p className="text-xs text-muted">{t('spaceIsolation.strictHelp')}</p>
          </>
        ) : (
          <>
            <p className="text-xs text-muted">{t('spaceIsolation.strictNotOnWindows')}</p>
            {space.strictMode && (
              <button
                type="button"
                className="btn justify-self-start"
                disabled={strict.busy}
                onClick={() => void toggleStrict()}
              >
                {t('spaceIsolation.strictTurnOff')}
              </button>
            )}
          </>
        )}
        {problem !== null && (
          <p
            role="alert"
            className="max-w-[600px] text-xs leading-[18px] whitespace-pre-line text-st-error"
          >
            {problem}
          </p>
        )}
        {strictHome && space.strictMode && probe === null && problem === null && (
          <p className="text-xs text-muted">{t('spaceIsolation.probing')}</p>
        )}
        {space.strictMode && probe !== null && <ProbeResults probe={probe} links={links} />}
      </div>
      <div className="grid w-full gap-1 px-3.5 py-2.5">
        <div className="flex min-h-7 w-full items-center justify-between gap-2.5 text-[13px] font-medium">
          <span>{t('spaceIsolation.configTitle')}</span>
          <div className="seg" role="group" aria-label={t('spaceIsolation.configTitle')}>
            <button
              type="button"
              disabled={config.busy}
              aria-pressed={!own}
              onClick={() => void chooseConfig(false)}
            >
              {t('spaceIsolation.configShared')}
            </button>
            <button
              type="button"
              disabled={config.busy}
              aria-pressed={own}
              onClick={() => void chooseConfig(true)}
            >
              {t('spaceIsolation.configOwn')}
            </button>
          </div>
        </div>
        <p className="text-xs text-muted">
          {t(own ? 'spaceIsolation.configOwnNote' : 'spaceIsolation.configSharedNote')}
        </p>
        {loadedPresets.error && (
          <p
            role="alert"
            className="max-w-[600px] text-xs leading-[18px] whitespace-pre-line text-st-error"
          >
            {loadedPresets.error}
          </p>
        )}
        {notice && (
          <p role="status" className="text-xs text-muted whitespace-pre-line">
            {notice}
          </p>
        )}
        <div className="flex flex-wrap items-center gap-3">
          {space.ownConfigDir === null && presets.length > 0 && (
            <label className="flex items-center gap-2 text-xs text-muted">
              {t('presets.start')}
              <select
                className="input w-auto"
                aria-label={t('presets.start')}
                value={presetId}
                disabled={config.busy}
                onChange={(event) => setPresetId(event.target.value)}
              >
                <option value="">{t('presets.none')}</option>
                {presets.map((preset) => (
                  <option key={preset.id} value={preset.id}>
                    {preset.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          {space.ownConfigDir === null && (
            <label className="flex items-center gap-2 text-xs text-muted">
              {t('spaceIsolation.startFrom')}
              <select
                className="input w-auto"
                value={from}
                disabled={config.busy}
                onChange={(event) => {
                  const value = event.currentTarget.value
                  if (value === 'base' || value === 'empty') setFrom(value)
                }}
              >
                <option value="base">{t('spaceIsolation.fromBase')}</option>
                <option value="empty">{t('spaceIsolation.fromEmpty')}</option>
              </select>
            </label>
          )}
        </div>
      </div>
    </RowGroup>
  )
}
