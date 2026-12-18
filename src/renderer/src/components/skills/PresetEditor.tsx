import { useState } from 'react'
import type { LibrarySkill, SkillPreset } from '../../../../shared/types'
import { t } from '../../strings/t'
import { ErrorBanner } from '../ErrorBanner'
import { useAction, useModal } from './hooks'

export function PresetEditor({
  preset,
  mode = 'new',
  skills,
  close,
  saved
}: {
  mode?: 'new' | 'rename' | 'add'
  preset?: SkillPreset
  skills: LibrarySkill[]
  close: () => void
  saved: (id: string) => Promise<void>
}): React.JSX.Element {
  const [name, setName] = useState(preset?.name ?? '')
  const [selected, setSelected] = useState(preset?.skills ?? [])
  const { busy, error, run } = useAction()
  const modal = useModal(close, busy)
  function save(added?: string): Promise<void> {
    return run(async () => {
      const id = preset?.id ?? crypto.randomUUID()
      await window.moly.saveSkillPreset({
        id,
        name,
        skills: added ? [...selected, added] : selected
      })
      await saved(id)
      if (!added) close()
      else setSelected([...selected, added])
    }, 'presets.failed')
  }
  return (
    <dialog {...modal} className="skills-decision skills-add" aria-labelledby="preset-editor-title">
      <h2 id="preset-editor-title">
        {t(mode === 'rename' ? 'presets.rename' : mode === 'add' ? 'presets.add' : 'presets.new')}
      </h2>
      <div className="skills-add-body">
        {mode !== 'add' && (
          <label className="field">
            {t('presets.name')}
            <input
              autoFocus
              className="input"
              aria-label={t('presets.name')}
              maxLength={80}
              value={name}
              onChange={(event) => setName(event.target.value)}
              disabled={busy}
            />
          </label>
        )}
        {mode !== 'rename' && (
          <div className="preset-selection">
            {mode === 'add' &&
              !skills.some((skill) => !skill.error && !selected.includes(skill.name)) && (
                <p className="text-xs text-muted">{t('presets.addEmpty')}</p>
              )}
            {skills
              .filter((skill) => !skill.error && (mode !== 'add' || !selected.includes(skill.name)))
              .map((skill) =>
                mode === 'add' ? (
                  <button
                    type="button"
                    key={skill.name}
                    className="preset-choice preset-add-choice"
                    disabled={busy}
                    onClick={() => void save(skill.name)}
                  >
                    <span>
                      <b>{skill.name}</b>
                      <span className="block text-xs text-muted">{skill.description}</span>
                    </span>
                  </button>
                ) : (
                  <label key={skill.name} className="preset-choice">
                    <input
                      type="checkbox"
                      aria-label={skill.name}
                      checked={selected.includes(skill.name)}
                      disabled={busy}
                      onChange={() =>
                        setSelected(
                          selected.includes(skill.name)
                            ? selected.filter((name) => name !== skill.name)
                            : [...selected, skill.name]
                        )
                      }
                    />
                    <span>
                      <b>{skill.name}</b>
                      <span className="block text-xs text-muted">{skill.description}</span>
                    </span>
                  </label>
                )
              )}
          </div>
        )}
        {error && <ErrorBanner message={error} />}
      </div>
      <footer>
        <button type="button" className="btn btn-lg" disabled={busy} onClick={close}>
          {t('presets.cancel')}
        </button>
        {mode !== 'add' && (
          <button
            type="button"
            className="btn btn-lg btn-primary"
            disabled={busy || !name.trim()}
            onClick={() => void save()}
          >
            {t(preset ? 'presets.save' : 'presets.create')}
          </button>
        )}
      </footer>
    </dialog>
  )
}
