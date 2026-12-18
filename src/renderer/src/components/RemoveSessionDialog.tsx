import { useState } from 'react'
import { removalSummary } from '../removal'
import { removeSession, useMoly } from '../store'
import { t } from '../strings/t'
import { ConfirmDialog } from './ConfirmDialog'

export function RemoveSessionDialog({
  sessionId,
  onClose
}: {
  sessionId: string
  onClose: () => void
}): React.JSX.Element | null {
  const state = useMoly((store) => store.state)
  const background = useMoly((store) => store.background[sessionId])
  const cliCheck = useMoly((store) => store.cliCheck)
  const session = state?.sessions.find(({ id }) => id === sessionId)
  const current =
    state && session ? removalSummary(state, session, background ?? [], cliCheck) : null
  const [saved] = useState(current)
  const summary = current ?? saved
  if (!summary) return null
  return (
    <ConfirmDialog
      title={t('remove.title')}
      subtitle={t('remove.what', { agent: summary.agent, task: summary.task })}
      confirmLabel={t('remove.confirm')}
      busyLabel={t('remove.removing')}
      onConfirm={() => removeSession(sessionId)}
      onClose={onClose}
    >
      <p>{t(summary.hasLog ? 'remove.body' : 'remove.bodyNoLog')}</p>
      {summary.previous > 0 && <p>{t('remove.previous', { count: summary.previous })}</p>}
      {summary.background > 0 && <p>{t('remove.background', { count: summary.background })}</p>}
      {summary.helpers && <p>{t('remove.helpers')}</p>}
      {summary.logUnnamed && <p>{t('remove.logUnnamed', { agent: summary.logUnnamed })}</p>}
      {summary.unverified && <p>{t('remove.unverified', { agent: summary.unverified })}</p>}
      {summary.openElsewhere && <p>{t('remove.openElsewhere')}</p>}
      <p>{t('remove.undo')}</p>
    </ConfirmDialog>
  )
}
