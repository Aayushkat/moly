import { Plus } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { HiggsfieldStatus } from '../../../shared/higgsfield'
import type { HiggsfieldAccount } from '../../../shared/types'
import type { GlyphState } from '../glyphs'
import { errorMessage } from '../format'
import { t } from '../strings/t'
import { StatusGlyph } from './StatusGlyph'

const STATUS_GLYPH: Record<HiggsfieldStatus, GlyphState> = {
  connected: 'done',
  signedOut: 'error',
  unreachable: 'error'
}

function HiggsfieldRow({
  account,
  signingIn,
  signIn
}: {
  account: HiggsfieldAccount
  signingIn: boolean
  signIn: (action: () => Promise<void>) => void
}): React.JSX.Element {
  const [status, setStatus] = useState<HiggsfieldStatus | null>(null)
  const [confirming, setConfirming] = useState(false)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    let active = true
    void window.moly
      .higgsfieldStatus(account.id)
      .then((value) => {
        if (active) setStatus(value)
      })
      .catch(() => {
        if (active) setStatus('unreachable')
      })
    return () => {
      active = false
    }
  }, [account.id, account.signedOut, signingIn])
  const remove = async (): Promise<void> => {
    setError(null)
    try {
      await window.moly.removeHiggsfieldAccount(account.id)
    } catch (failure) {
      setError(errorMessage(failure))
    }
  }
  return (
    <li className="grid min-h-9 grid-cols-[minmax(0,1fr)_7.5rem_11rem] items-start gap-x-4 py-1 text-[13px] font-normal">
      <div className="min-w-0">
        <p className="flex min-h-6 items-center">
          <span className="truncate font-medium">{account.label}</span>
        </p>
        {confirming && <p className="mt-1 text-xs text-muted">{t('higgsfield.removeConfirm')}</p>}
        {error && (
          <p role="alert" className="text-xs text-st-error">
            {error}
          </p>
        )}
      </div>
      <span className="flex min-h-6 items-center gap-1.5 text-xs text-muted">
        <StatusGlyph state={status ? STATUS_GLYPH[status] : 'idle'} />
        {t(status ? `higgsfield.${status}` : 'accounts.checking')}
      </span>
      {confirming ? (
        <div role="group" aria-label={t('accounts.remove')} className="flex justify-end gap-2">
          <button type="button" className="btn" onClick={() => setConfirming(false)}>
            {t('common.cancel')}
          </button>
          <button type="button" className="btn btn-primary" onClick={() => void remove()}>
            {t('accounts.remove')}
          </button>
        </div>
      ) : (
        <div className="flex justify-end gap-2">
          {(status === 'signedOut' || status === 'unreachable') && (
            <button
              type="button"
              className="btn"
              disabled={signingIn}
              onClick={() => signIn(() => window.moly.signInHiggsfieldAgain(account.id))}
            >
              {t('accounts.signInAgain')}
            </button>
          )}
          <button type="button" className="btn btn-ghost" onClick={() => setConfirming(true)}>
            {t('accounts.remove')}
          </button>
        </div>
      )}
    </li>
  )
}

export function HiggsfieldAccounts({
  accounts
}: {
  accounts: HiggsfieldAccount[]
}): React.JSX.Element {
  const [signingIn, setSigningIn] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const signIn = (action: () => Promise<void>): void => {
    setError(null)
    setSigningIn(true)
    action()
      .catch((failure: unknown) => setError(errorMessage(failure)))
      .finally(() => setSigningIn(false))
  }
  const title = t('higgsfield.title')
  return (
    <section aria-label={title} className="grid gap-1.5">
      <h3 className="text-xs font-medium text-muted">{title}</h3>
      {accounts.length === 0 ? (
        <p className="text-xs text-muted">{t('higgsfield.empty')}</p>
      ) : (
        <ul>
          {accounts.map((account) => (
            <HiggsfieldRow
              key={account.id}
              account={account}
              signingIn={signingIn}
              signIn={signIn}
            />
          ))}
        </ul>
      )}
      {signingIn ? (
        <div role="status" className="flex min-h-6 items-center gap-2 text-xs text-muted">
          <StatusGlyph state="running" />
          {t('higgsfield.waiting')}
          <button
            type="button"
            className="btn"
            onClick={() => {
              window.moly
                .cancelHiggsfieldSignIn()
                .catch((failure: unknown) => setError(errorMessage(failure)))
            }}
          >
            {t('common.cancel')}
          </button>
        </div>
      ) : (
        <div className="flex items-center gap-2">
          <button
            type="button"
            className="btn"
            onClick={() => signIn(() => window.moly.addHiggsfieldAccount())}
          >
            <Plus />
            {t('higgsfield.add')}
          </button>
        </div>
      )}
      {error && (
        <p role="alert" className="text-xs text-st-error">
          {error}
        </p>
      )}
    </section>
  )
}
