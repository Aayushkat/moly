import { useState } from 'react'
import type { LibrarySkill, SkillFlow } from '../../../../shared/types'
import { t } from '../../strings/t'
import { ErrorBanner } from '../ErrorBanner'
import { useAction, useModal } from './hooks'
import { SkillPicker } from './SkillPicker'

export function SkillFlowEditor({
  flow,
  mode = 'new',
  skills,
  close,
  saved
}: {
  mode?: 'new' | 'rename' | 'add'
  flow?: SkillFlow
  skills: LibrarySkill[]
  close: () => void
  saved: (id: string) => Promise<void>
}): React.JSX.Element {
  const [name, setName] = useState(flow?.name ?? '')
  const { busy, error, run } = useAction()
  const modal = useModal(close, busy)
  const present = flow?.skills ?? []
  function save(added?: string): Promise<void> {
    return run(async () => {
      const id = flow?.id ?? crypto.randomUUID()
      await window.moly.saveSkillFlow({
        id,
        name,
        skills: added ? [...present, added] : present
      })
      await saved(id)
      close()
    }, 'skillFlows.failed')
  }
  return (
    <dialog
      {...modal}
      className="skills-decision skills-add"
      aria-labelledby="skill-flow-editor-title"
    >
      <h2 id="skill-flow-editor-title">{t(`skillFlows.${mode}`)}</h2>
      <div className="skills-add-body">
        {mode !== 'add' && (
          <label className="field">
            {t('skillFlows.name')}
            <input
              autoFocus
              className="input"
              aria-label={t('skillFlows.name')}
              maxLength={80}
              value={name}
              onChange={(event) => setName(event.target.value)}
              disabled={busy}
            />
          </label>
        )}
        {mode === 'add' && (
          <SkillPicker
            skills={skills}
            taken={present}
            disabled={busy}
            pick={(name) => void save(name)}
          />
        )}
        {error && <ErrorBanner message={error} />}
      </div>
      <footer>
        <button type="button" className="btn btn-lg" disabled={busy} onClick={close}>
          {t('skillFlows.cancel')}
        </button>
        {mode !== 'add' && (
          <button
            type="button"
            className="btn btn-lg btn-primary"
            disabled={busy || !name.trim()}
            onClick={() => void save()}
          >
            {t(flow ? 'skillFlows.save' : 'skillFlows.create')}
          </button>
        )}
      </footer>
    </dialog>
  )
}
