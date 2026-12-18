import { useState } from 'react'
import { ArrowDown, ArrowUp, List, Trash, X, Plus, Sparkles, Globe, Box } from 'lucide-react'
import type { ScopeKey, SkillPreset, SkillsSnapshot } from '../../../../shared/types'
import { t } from '../../strings/t'
import { ErrorBanner } from '../ErrorBanner'
import { SpaceMark } from '../SpaceMark'
import { useMoly } from '../../store'
import { scopeKey, presetCount, presetTotal } from './view-model'
import { useAction } from './hooks'
import { PresetEditor } from './PresetEditor'
import { PresetPill } from './PresetApply'

export function PresetView({
  preset,
  data,
  refresh,
  deleted,
  apply,
  openScope
}: {
  preset: SkillPreset
  data: SkillsSnapshot
  refresh: () => Promise<void>
  deleted: () => void
  apply: () => void
  openScope: (key: ScopeKey) => void
}): React.JSX.Element {
  const [editing, setEditing] = useState<'rename' | 'add' | null>(null)
  const spaces = useMoly((store) => store.state?.spaces)
  const { busy, error, run } = useAction()
  function change(action: () => Promise<void>): Promise<void> {
    return run(async () => {
      await action()
      await refresh()
    }, 'presets.failed')
  }
  const presets = data.presets
  const position = presets.findIndex((p) => p.id === preset.id)
  function move(offset: number): Promise<void> {
    const ids = presets.map((p) => p.id)
    const other = position + offset
    ;[ids[position], ids[other]] = [ids[other], ids[position]]
    return window.moly.reorderSkillPresets(ids)
  }
  const using = data.scopes.filter((scope) => presetCount(preset, scope))
  return (
    <>
      <header className="skills-head skills-library-head preset-head">
        <div>
          <h2>
            <List className="inline" />
            <span className="preset-name truncate" title={preset.name}>
              {preset.name}
            </span>
          </h2>
          <p>{t('presets.intro')}</p>
        </div>
        <div className="preset-actions">
          <button
            type="button"
            className="icon-btn"
            aria-label={t('presets.moveUp')}
            disabled={busy || position === 0}
            onClick={() => void change(() => move(-1))}
          >
            <ArrowUp />
          </button>
          <button
            type="button"
            className="icon-btn"
            aria-label={t('presets.moveDown')}
            disabled={busy || position === presets.length - 1}
            onClick={() => void change(() => move(1))}
          >
            <ArrowDown />
          </button>
          <button
            type="button"
            className="btn btn-lg btn-ghost"
            disabled={busy}
            onClick={() => setEditing('rename')}
          >
            {t('presets.rename')}
          </button>
          <button
            type="button"
            className="btn btn-lg btn-ghost"
            disabled={busy}
            onClick={() =>
              void change(async () => {
                await window.moly.deleteSkillPreset(preset.id)
                deleted()
              })
            }
          >
            <Trash />
            {t('presets.delete')}
          </button>
          <button
            type="button"
            className="btn btn-lg"
            disabled={busy}
            onClick={() => setEditing('add')}
          >
            <Plus />
            {t('presets.add')}
          </button>
          <button type="button" className="btn btn-lg btn-primary" disabled={busy} onClick={apply}>
            {t('presets.applyTo')}
          </button>
        </div>
      </header>
      {error && <ErrorBanner message={error} />}
      <div className="skills-table-scroll">
        <table className="skills-table">
          <tbody>
            {[...new Set(preset.skills)].map((name) => (
              <tr key={name}>
                <td>
                  <b>{name}</b>
                  <p className="truncate">
                    {data.skills.find((skill) => skill.name === name)?.description ??
                      t('presets.missingSkill')}
                  </p>
                </td>
                <td>
                  <button
                    type="button"
                    className="icon-btn"
                    aria-label={`${t('presets.remove')}: ${name}`}
                    disabled={busy}
                    onClick={() =>
                      void change(() =>
                        window.moly.saveSkillPreset({
                          ...preset,
                          skills: preset.skills.filter((skill) => skill !== name)
                        })
                      )
                    }
                  >
                    <X />
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <h3 className="preset-section-title">{t('presets.inUse')}</h3>
      <div className="preset-pills">
        {using.length ? (
          using.map((scope) => {
            const spaceId = scope.scope.kind === 'space' ? scope.scope.spaceId : null
            const space = spaces?.find((space) => space.id === spaceId)
            const glyph =
              scope.scope.kind === 'base' ? (
                <Globe />
              ) : scope.scope.kind === 'project' ? (
                <Box />
              ) : (
                space && <SpaceMark space={space} />
              )
            return (
              <PresetPill
                key={scopeKey(scope.scope)}
                label={scope.label}
                count={presetCount(preset, scope)}
                total={presetTotal(preset, data.skills)}
                glyph={glyph}
                onClick={() => openScope(scopeKey(scope.scope))}
              />
            )
          })
        ) : (
          <p className="text-xs text-muted">{t('presets.unused')}</p>
        )}
      </div>
      <p className="skills-note mt-4">
        <Sparkles aria-hidden="true" />
        <span>
          {t('presets.startNoteBefore')}
          <b>{t('presets.start')}</b>
          {t('presets.startNoteAfter')}
        </span>
      </p>
      {editing && (
        <PresetEditor
          mode={editing}
          preset={preset}
          skills={data.skills}
          close={() => setEditing(null)}
          saved={refresh}
        />
      )}
    </>
  )
}
