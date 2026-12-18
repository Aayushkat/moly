import { Flag, X } from 'lucide-react'
import { Fragment, useState } from 'react'
import { goalToggle, hasGoalControls } from '../../../shared/goal'
import type { GoalAction, Session } from '../../../shared/types'
import { agentName, goalStatsOf, type GoalStat } from '../format'
import { noteWarning, runUserTurn } from '../store'
import { t } from '../strings/t'

const FRAME =
  'mb-1.5 flex h-8 items-center gap-2 rounded-md border border-line pr-1.5 pl-2.5 text-xs'

// Every action runs agent work or an agent call, so each waits for main's answer.
export function GoalRow({ session }: { session: Session }): React.JSX.Element {
  const { goal } = session
  const agent = agentName(session.agent)
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState('')
  const [busy, setBusy] = useState(false)

  const perform = (action: GoalAction, then?: () => void): void => {
    setBusy(true)
    runUserTurn(
      window.moly
        .controlGoal(session.id, action)
        .then(({ warning }) => {
          noteWarning(session.id, warning)
          then?.()
        })
        .finally(() => setBusy(false)),
      session.id
    )
  }

  if (editing) {
    return (
      <form
        aria-label={t('goal.label')}
        className={`${FRAME} focus-within:border-accent`}
        onSubmit={(event) => {
          event.preventDefault()
          perform({ type: 'set', objective: draft }, () => {
            setEditing(false)
            setDraft('')
          })
        }}
      >
        <Flag className="lucide size-3.5 flex-none text-muted" />
        <input
          autoFocus
          aria-label={t('goal.setLabel', { agent })}
          className="input h-6 min-w-0 flex-1 border-0 bg-transparent px-0 focus:shadow-none"
          placeholder={t('goal.placeholder', { agent })}
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Escape') setEditing(false)
          }}
        />
        <button type="submit" className="btn btn-primary" disabled={busy || !draft.trim()}>
          {t('goal.save')}
        </button>
        <button
          type="button"
          className="btn btn-ghost"
          disabled={busy}
          onClick={() => setEditing(false)}
        >
          {t('common.cancel')}
        </button>
      </form>
    )
  }

  if (!goal) {
    return (
      <div className="mb-1.5 flex h-8 items-center">
        <button type="button" className="btn btn-ghost pl-2.5" onClick={() => setEditing(true)}>
          <Flag />
          {t('goal.set')}
        </button>
      </div>
    )
  }

  const toggle = goalToggle(session.agent, goal.status)
  const stats: GoalStat[] = goalStatsOf(goal)
  if (!goal.confirmed) {
    stats.push({
      label: t('goal.unconfirmed'),
      mono: false,
      title: t('goal.unconfirmedHint', { agent })
    })
  }
  return (
    <section aria-label={t('goal.label')} className={FRAME}>
      <Flag className="lucide size-3.5 flex-none text-muted" />
      {hasGoalControls(session.agent) && (
        <span className="flex-none text-muted">{t(`goal.status.${goal.status}`)}</span>
      )}
      <p className="min-w-0 flex-1 truncate" title={goal.objective}>
        {goal.objective}
      </p>
      <span className="flex-none text-[11px] text-muted">
        {stats.map(({ label, mono, title }, index) => (
          <Fragment key={label}>
            {index > 0 && <span className="sep">{'·'}</span>}
            <span className={mono ? 'num' : undefined} title={title}>
              {label}
            </span>
          </Fragment>
        ))}
      </span>
      {toggle && (
        <button
          type="button"
          className="btn btn-ghost"
          disabled={busy}
          onClick={() => perform({ type: toggle })}
        >
          {t(`goal.${toggle}`)}
        </button>
      )}
      <button
        type="button"
        className="icon-btn sm"
        aria-label={t('goal.remove')}
        title={t('goal.remove')}
        disabled={busy}
        onClick={() => perform({ type: 'clear' })}
      >
        <X />
      </button>
    </section>
  )
}
