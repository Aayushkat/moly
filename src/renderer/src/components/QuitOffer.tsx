import { useState } from 'react'
import { isLiveSession } from '../../../shared/sessions'
import type { AppState, Session } from '../../../shared/types'
import { run } from '../store'
import { plural, t } from '../strings/t'

export function QuitOfferBar({ state }: { state: AppState }): React.JSX.Element | null {
  const [dismissed, setDismissed] = useState(false)
  const waiting = state.sessions.filter(
    (session) => session.quitWork && isLiveSession(session)
  ).length
  if (dismissed || waiting === 0) return null
  return (
    <aside
      className="flex shrink-0 items-center gap-2 border-b border-line py-2 pl-6 pr-5 text-xs"
      role="status"
    >
      <span className="flex-1">{plural('quitOffer.stopped', waiting)}</span>
      <button type="button" className="btn btn-ghost" onClick={() => setDismissed(true)}>
        {t('quitOffer.notNow')}
      </button>
      <button type="button" className="btn" onClick={() => run(window.moly.resumeQuitWork())}>
        {t('quitOffer.resumeAll')}
      </button>
    </aside>
  )
}

export function QuitWorkCard({ session }: { session: Session }): React.JSX.Element | null {
  if (!session.quitWork) return null
  return (
    <section aria-label={t('quitOffer.session')} className="card flex flex-col gap-2 p-3">
      <h3 className="text-[13px] font-semibold">{t('quitOffer.session')}</h3>
      {session.quitWork.length > 0 && (
        <ul className="text-xs text-muted">
          {session.quitWork.map((line, index) => (
            <li key={index} className="[overflow-wrap:anywhere]">
              {line}
            </li>
          ))}
        </ul>
      )}
      <div>
        <button
          type="button"
          className="btn"
          onClick={() => run(window.moly.resumeQuitWork(session.id), session.id)}
        >
          {t('quitOffer.resume')}
        </button>
      </div>
    </section>
  )
}
