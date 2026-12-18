import { useState } from 'react'
import { plural, t } from '../strings/t'
import type { MoveTarget } from '../account-freeze'
import { moveSessions } from '../store'
import { ConfirmDialog } from './ConfirmDialog'

function question(target: MoveTarget): string {
  const vars = { label: target.account.label }
  return target.remaining === null
    ? plural('limits.freeze.moveUnknownLeft', target.sessions.length, vars)
    : plural('limits.freeze.moveQuestion', target.sessions.length, {
        ...vars,
        percent: Math.round(target.remaining)
      })
}

export function MoveSessionsDialog({
  targets,
  onClose
}: {
  targets: MoveTarget[]
  onClose: () => void
}): React.JSX.Element {
  const [chosen, setChosen] = useState(targets[0])
  const [choosing, setChoosing] = useState(false)
  const others = targets.filter((target) => target.account.id !== chosen.account.id)
  return (
    <ConfirmDialog
      title={t('limits.freeze.moveTitle')}
      confirmLabel={t('limits.freeze.move')}
      busyLabel={t('limits.freeze.move')}
      cancelLabel={t('limits.freeze.keep')}
      aside={
        others.length > 0 && (
          <button type="button" className="btn" onClick={() => setChoosing(!choosing)}>
            {t('limits.freeze.chooseAnother')}
          </button>
        )
      }
      onConfirm={() => moveSessions(chosen.sessions, chosen.account)}
      onClose={onClose}
    >
      <p>{question(chosen)}</p>
      {choosing && (
        <div className="grid gap-1">
          {others.map((target) => (
            <button
              key={target.account.id}
              type="button"
              className="btn justify-start"
              onClick={() => {
                setChosen(target)
                setChoosing(false)
              }}
            >
              {t('limits.freeze.moveTo', { label: target.account.label })}
            </button>
          ))}
        </div>
      )}
    </ConfirmDialog>
  )
}
