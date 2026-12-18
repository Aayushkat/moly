import { Check, List } from 'lucide-react'
import { useState } from 'react'
import { type SkillPreset, type SkillsScope, type PresetResult } from '../../../../shared/types'
import { t } from '../../strings/t'
import { ErrorBanner } from '../ErrorBanner'
import { ScopePicker } from './ScopePicker'
import { placeable, managed, scopeKey, switchTargets } from './view-model'
import { useAction, useModal } from './hooks'

export function PresetPill({
  label,
  count,
  total,
  glyph,
  onClick
}: {
  label: string
  count: number
  total: number
  glyph?: React.ReactNode
  onClick: () => void
}): React.JSX.Element {
  const full = total > 0 && count === total
  return (
    <button
      type="button"
      className={`preset-pill ${full ? 'full' : count ? 'part' : ''}`}
      onClick={onClick}
    >
      {glyph ?? (full ? <Check aria-hidden="true" /> : <List aria-hidden="true" />)}
      <span className="preset-name truncate" title={label}>
        {label}
      </span>{' '}
      <span className="num">{t('presets.count', { count, total })}</span>
    </button>
  )
}
export function PresetApply({
  preset,
  scopes,
  initialScope,
  close,
  applied
}: {
  preset: SkillPreset
  scopes: SkillsScope[]
  initialScope?: SkillsScope
  close: () => void
  applied: (result: PresetResult) => Promise<void>
}): React.JSX.Element {
  const available = scopes.filter(placeable)
  const [key, setKey] = useState(
    initialScope ? scopeKey(initialScope.scope) : available[0] ? scopeKey(available[0].scope) : ''
  )
  const { busy, error, run } = useAction()
  const modal = useModal(close, busy)
  const scope = available.find((scope) => scopeKey(scope.scope) === key)
  const targets = scope ? switchTargets(scope) : []
  function apply(enabled: boolean): Promise<void> {
    return run(async () => {
      const result = await window.moly.applySkillPreset(
        preset.id,
        targets.map((target) => target.id),
        enabled
      )
      await applied(result)
      close()
    }, 'presets.failed')
  }
  return (
    <dialog {...modal} className="skills-decision skills-add" aria-labelledby="preset-apply-title">
      <h2 id="preset-apply-title">
        {t('presets.apply')} {preset.name}
      </h2>
      <div className="skills-add-body">
        <ScopePicker
          label={t('presets.to')}
          scopes={available}
          scope={key}
          onScope={setKey}
          disabled={busy}
        />
        <p className="skills-add-hint">{t('skills.turnOnNote')}</p>
        <div className="skills-table-scroll">
          <table className="skills-table preset-apply-table">
            <tbody>
              {preset.skills.map((name) => {
                const states = targets.map((target) => target.states[name] ?? 'absent')
                const state = states.includes('foreign')
                  ? 'foreign'
                  : states.length && states.every(managed)
                    ? 'ok'
                    : 'update'
                return (
                  <tr key={name}>
                    <td>
                      <b>{name}</b>
                    </td>
                    <td>
                      <span className={`preset-state ${state}`}>
                        {state === 'ok' && <Check aria-hidden="true" />}
                        {t(
                          states.includes('foreign')
                            ? 'presets.skipped'
                            : states.length && states.every(managed)
                              ? 'presets.alreadyOn'
                              : 'presets.turnsOn'
                        )}
                      </span>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
        {error && <ErrorBanner message={error} />}
      </div>
      <footer>
        <button type="button" className="btn btn-lg" disabled={busy} onClick={close}>
          {t('presets.cancel')}
        </button>
        <button
          type="button"
          className="btn btn-lg"
          disabled={busy || !targets.length}
          onClick={() => void apply(false)}
        >
          {t('presets.off')}
        </button>
        <button
          type="button"
          className="btn btn-lg btn-primary"
          disabled={busy || !targets.length}
          onClick={() => void apply(true)}
        >
          {t('presets.apply')}
        </button>
      </footer>
    </dialog>
  )
}
