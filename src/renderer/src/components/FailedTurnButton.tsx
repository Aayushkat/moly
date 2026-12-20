import { Play, Send } from 'lucide-react'
import { useState } from 'react'
import type { Session } from '../../../shared/types'
import { noteWarning, runUserTurn } from '../store'
import { t } from '../strings/t'
import { StatusGlyph } from './StatusGlyph'

const ICON = { resend: Send, continue: Play }

export function FailedTurnButton({
  session,
  className
}: {
  session: Session
  className: string
}): React.JSX.Element | null {
  const [busy, setBusy] = useState(false)
  const { failedTurn } = session
  if (!failedTurn) return null
  const Icon = ICON[failedTurn.action]
  const click = (): void => {
    setBusy(true)
    runUserTurn(
      window.moly
        .retryFailedTurn(session.id, failedTurn.id)
        .then(({ warning }) => noteWarning(session.id, warning))
        .finally(() => setBusy(false)),
      session.id
    )
  }
  return (
    <button type="button" className={className} disabled={busy} aria-busy={busy} onClick={click}>
      {busy ? <StatusGlyph state="running" /> : <Icon className="lucide size-3.5" />}
      {t(`chat.failedTurn.${failedTurn.action}.${busy ? 'busy' : 'action'}`)}
    </button>
  )
}
