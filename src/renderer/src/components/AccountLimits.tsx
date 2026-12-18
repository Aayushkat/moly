import { useState } from 'react'
import type { AgentKind, LimitSnapshot } from '../../../shared/types'
import { autoStartStatus, monoRuns, readFailureView, windowRows } from '../account-limits'
import { useNow } from '../hooks'
import { run, startAccountLogin } from '../store'
import { t } from '../strings/t'
import { UsageBar } from '../UsageBar'

export function MonoText({ text }: { text: string }): React.JSX.Element {
  return (
    <>
      {monoRuns(text).map((run, index) =>
        run.mono ? (
          <span key={index} className={`num ${run.text.endsWith('%') ? 'text-fg' : ''}`}>
            {run.text}
          </span>
        ) : (
          run.text
        )
      )}
    </>
  )
}

export function LimitRows({
  snapshot,
  vendor,
  signedOut
}: {
  snapshot: LimitSnapshot | undefined
  vendor: AgentKind
  signedOut: boolean
}): React.JSX.Element {
  const now = useNow()
  return (
    <div className="ml-6 mt-1 grid grid-cols-[2.5rem_4.75rem_auto] items-center gap-x-2.5 gap-y-0.5 text-xs">
      {windowRows(snapshot, vendor, now, signedOut).map(({ key, label, percent, stale, text }) => (
        <div key={key} className="contents">
          <span className="text-muted">{label}</span>
          <span className={stale ? 'opacity-40' : undefined}>
            {percent === undefined ? (
              <span className="bar w-full" />
            ) : (
              <UsageBar label={label} percent={percent} className="w-full" />
            )}
          </span>
          <span className="whitespace-nowrap text-muted">
            <MonoText text={text} />
          </span>
        </div>
      ))}
    </div>
  )
}

export function ReadFailure({
  kind,
  accountId,
  snapshot,
  busy
}: {
  kind: AgentKind
  accountId: string
  snapshot: LimitSnapshot | undefined
  busy: boolean
}): React.JSX.Element | null {
  const now = useNow()
  const [retrying, setRetrying] = useState(false)
  const failure = readFailureView(snapshot, now)
  if (!failure) return null
  return (
    <p className="ml-6 mt-1 text-xs">
      <span className="text-st-error">{failure.text}</span>
      {failure.retry && '\u00a0'}
      {failure.retry && (
        <button
          type="button"
          className="link"
          disabled={retrying}
          onClick={() => {
            setRetrying(true)
            run(window.moly.refreshLimits(accountId).finally(() => setRetrying(false)))
          }}
        >
          {t('common.retry')}
        </button>
      )}
      {failure.signIn && (failure.retry ? '\u00a0·\u00a0' : '\u00a0')}
      {failure.signIn && (
        <button
          type="button"
          className="link"
          disabled={busy}
          onClick={() => startAccountLogin(kind, { accountId })}
        >
          {t('accounts.signInAgain')}
        </button>
      )}
    </p>
  )
}

export function AutoStartStatus({
  snapshot
}: {
  snapshot: LimitSnapshot | undefined
}): React.JSX.Element | null {
  const status = autoStartStatus(snapshot, useNow())
  if (!status) return null
  return status.error ? (
    <span role="alert" className="text-st-error">
      {status.text}
    </span>
  ) : (
    <span className="text-muted">
      {' '}
      <MonoText text={t('limits.autoStartStatus', { text: status.text })} />
    </span>
  )
}
