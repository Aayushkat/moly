import { useState } from 'react'
import { ArrowDown, ArrowUp, Lock, Plus, SquareX, Trash2, X } from 'lucide-react'
import type { LibrarySkill, SkillFlow } from '../../../../shared/types'
import { t } from '../../strings/t'
import { ConfirmDialog } from '../ConfirmDialog'
import { ErrorBanner } from '../ErrorBanner'
import { useAction, useModal } from './hooks'
import { SkillPicker } from './SkillPicker'

export function ReviewPresetCard({
  flow,
  skills,
  places,
  refresh
}: {
  flow: SkillFlow
  skills: LibrarySkill[]
  places: string[]
  refresh: () => Promise<void>
}): React.JSX.Element {
  const [name, setName] = useState(flow.name)
  const [shown, setShown] = useState(flow.name)
  if (shown !== flow.name) {
    setShown(flow.name)
    setName(flow.name)
  }
  const [adding, setAdding] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const { busy, error, run } = useAction()
  const save = (change: Partial<Pick<SkillFlow, 'name' | 'skills'>>): Promise<true | undefined> =>
    run(async () => {
      await window.moly.saveSkillFlow({ ...flow, ...change })
      await refresh()
      return true as const
    }, 'skillFlows.failed')
  async function rename(): Promise<void> {
    const trimmed = name.trim()
    setName(trimmed)
    if (trimmed === flow.name) return setName(flow.name)
    if (!(await save({ name: trimmed }))) setName(flow.name)
  }
  function move(index: number, offset: number): void {
    const steps = [...flow.skills]
    ;[steps[index], steps[index + offset]] = [steps[index + offset], steps[index]]
    void save({ skills: steps })
  }
  const library = new Set(skills.map((skill) => skill.name))
  return (
    <article className="preset-card" aria-label={flow.name}>
      <header>
        <input
          className="preset-card-name"
          aria-label={t('skillFlows.card.name')}
          maxLength={80}
          value={name}
          disabled={busy}
          onChange={(event) => setName(event.target.value)}
          onBlur={() => void rename()}
          onKeyDown={(event) => {
            if (event.key === 'Enter') event.currentTarget.blur()
            if (event.key === 'Escape') setName(flow.name)
          }}
        />
        <button
          type="button"
          className="icon-btn"
          aria-label={t('skillFlows.card.delete', { name: flow.name })}
          title={t('skillFlows.card.delete', { name: flow.name })}
          disabled={busy}
          onClick={() => setDeleting(true)}
        >
          <Trash2 />
        </button>
      </header>
      {error && <ErrorBanner message={error} />}
      <ol className="preset-card-steps">
        {flow.skills.length === 0 && <li className="text-muted">{t('skillFlows.card.noSteps')}</li>}
        {flow.skills.map((step, index) => {
          const gone = !library.has(step)
          return (
            <li key={step} className="preset-card-step">
              <span className="num text-muted">{index + 1}</span>
              <span className="min-w-0 flex-1 truncate" title={step}>
                {gone ? (
                  <>
                    <SquareX
                      aria-hidden="true"
                      className="lucide mr-1 inline size-3.5 text-st-error"
                    />
                    <s>{step}</s>
                    <span className="ml-1 text-xs text-muted">{t('skillFlows.missingSkill')}</span>
                  </>
                ) : (
                  step
                )}
              </span>
              {!gone && (
                <>
                  <button
                    type="button"
                    className="icon-btn sm"
                    aria-label={`${t('skillFlows.moveUp')}: ${step}`}
                    disabled={busy || index === 0}
                    onClick={() => move(index, -1)}
                  >
                    <ArrowUp />
                  </button>
                  <button
                    type="button"
                    className="icon-btn sm"
                    aria-label={`${t('skillFlows.moveDown')}: ${step}`}
                    disabled={busy || index === flow.skills.length - 1}
                    onClick={() => move(index, 1)}
                  >
                    <ArrowDown />
                  </button>
                </>
              )}
              <button
                type="button"
                className={gone ? 'btn' : 'icon-btn sm'}
                aria-label={`${t('skillFlows.card.removeStep')}: ${step}`}
                disabled={busy}
                onClick={() => void save({ skills: flow.skills.filter((skill) => skill !== step) })}
              >
                {gone ? t('skillFlows.card.removeStep') : <X />}
              </button>
            </li>
          )
        })}
        <li className="preset-card-step is-fixed">
          <Lock aria-hidden="true" className="lucide size-3.5 opacity-40" />
          <span className="min-w-0 flex-1">
            {t(`skillFlows.card.fixes.${flow.kind}`)}
            <span className="block text-xs text-muted">{t('skillFlows.card.fixesNote')}</span>
          </span>
        </li>
      </ol>
      <button
        type="button"
        className="btn self-start"
        disabled={busy}
        onClick={() => setAdding(true)}
      >
        <Plus aria-hidden="true" />
        {t('skillFlows.card.addStep')}
      </button>
      <footer className="text-xs text-muted">
        {places.length
          ? t('skillFlows.card.usedIn', { places: places.join(' · ') })
          : t('skillFlows.card.notUsed')}
      </footer>
      {adding && (
        <AddStepDialog
          skills={skills}
          taken={flow.skills}
          close={() => setAdding(false)}
          add={(step) => save({ skills: [...flow.skills, step] })}
        />
      )}
      {deleting && (
        <ConfirmDialog
          danger
          title={t('skillFlows.card.deleteTitle', { name: flow.name })}
          confirmLabel={t('skillFlows.card.delete', { name: flow.name })}
          busyLabel={t('skillFlows.card.deleting')}
          onConfirm={async () => {
            await window.moly.deleteSkillFlow(flow.id)
            await refresh()
          }}
          onClose={() => setDeleting(false)}
        >
          <p>
            {places.length
              ? t('skillFlows.card.deleteUsed', { places: places.join(' · ') })
              : t('skillFlows.card.deleteUnused')}
          </p>
        </ConfirmDialog>
      )}
    </article>
  )
}

function AddStepDialog({
  skills,
  taken,
  close,
  add
}: {
  skills: LibrarySkill[]
  taken: string[]
  close: () => void
  add: (step: string) => Promise<unknown>
}): React.JSX.Element {
  const modal = useModal(close, false)
  return (
    <dialog {...modal} className="skills-decision skills-add" aria-labelledby="add-step-title">
      <h2 id="add-step-title">{t('skillFlows.card.addStep')}</h2>
      <div className="skills-add-body">
        <SkillPicker
          skills={skills}
          taken={taken}
          pick={(step) => {
            close()
            void add(step)
          }}
        />
      </div>
      <footer>
        <button type="button" className="btn btn-lg" onClick={close}>
          {t('skillFlows.cancel')}
        </button>
      </footer>
    </dialog>
  )
}
