import { useId, useState, type FormEvent } from 'react'
import { AlertCircle, Check, Clock, Eye, EyeOff, KeyRound, Lock, X } from 'lucide-react'
import type { SecretRequest, SecretRequestAnswer } from '../../../shared/types'
import { MAX_SECRET_VALUE_CHARS } from '../../../shared/project-secret-limits'
import { countLabel } from '../format'
import { plural, pluralAround, t, tAround } from '../strings/t'
import { ErrorBanner } from './ErrorBanner'
import { ErrorLine } from './ErrorLine'
import { useAction, useLoaded } from './skills/hooks'

type Answer = (values: Record<string, string> | null) => Promise<void>

// Typed values live only in this card's state: they are cleared once Save is answered, and they
// leave with the card on Decline or unmount.
export function SecretRequestCard({
  request,
  agent,
  answer
}: {
  request: SecretRequest
  agent: string
  answer: Answer
}): React.JSX.Element {
  const fieldId = useId()
  const [values, setValues] = useState<Record<string, string>>({})
  const [shown, setShown] = useState<ReadonlySet<string>>(new Set())
  const [tooLong, setTooLong] = useState<string | null>(null)
  const { busy, error, run } = useAction()
  const count = request.names.length
  const title = plural('projectSecrets.card.wants', count, { agent })
  const typed = Object.fromEntries(Object.entries(values).filter(([, value]) => value !== ''))

  const save = async (event: FormEvent): Promise<void> => {
    event.preventDefault()
    const long = Object.keys(typed).find((name) => typed[name].length > MAX_SECRET_VALUE_CHARS)
    setTooLong(long ?? null)
    if (long) return
    await run(async () => {
      await answer(typed)
      setValues({})
    }, 'projectSecrets.card.failed')
  }
  const toggle = (name: string): void =>
    setShown((current) => {
      const next = new Set(current)
      if (!next.delete(name)) next.add(name)
      return next
    })

  return (
    <form
      role="group"
      aria-label={title}
      className="card request-card grid gap-2.5 border-line-strong p-3.5 text-xs"
      onSubmit={(event) => void save(event)}
    >
      <h4 className="flex items-center gap-1.5 text-[13px] font-semibold">
        <KeyRound aria-hidden="true" className="size-4" />
        {title}
      </h4>
      <p className="[overflow-wrap:anywhere]">
        <q>{request.purpose}</q>
      </p>
      <p className="flex items-center gap-1.5 text-muted">
        <Clock aria-hidden="true" className="size-[13px] shrink-0" />
        {plural('projectSecrets.card.waiting', count)}
      </p>
      <fieldset disabled={busy} className="grid gap-2">
        {request.names.map((name, index) => {
          const visible = shown.has(name)
          const label = t('projectSecrets.card.show', { name })
          return (
            <div key={name} className="grid gap-1">
              <label htmlFor={`${fieldId}-${index}`} className="font-mono">
                {name}
              </label>
              <span className="flex gap-1">
                <input
                  id={`${fieldId}-${index}`}
                  type={visible ? 'text' : 'password'}
                  autoComplete="new-password"
                  spellCheck={false}
                  className="input min-w-0 flex-1 font-mono"
                  value={values[name] ?? ''}
                  onChange={({ target }) =>
                    setValues((current) => ({ ...current, [name]: target.value }))
                  }
                />
                <button
                  type="button"
                  className="icon-btn"
                  aria-pressed={visible}
                  aria-label={label}
                  title={label}
                  onClick={() => toggle(name)}
                >
                  {visible ? <EyeOff aria-hidden="true" /> : <Eye aria-hidden="true" />}
                </button>
              </span>
            </div>
          )
        })}
      </fieldset>
      {tooLong && (
        <ErrorLine>
          {t('projectSecrets.valueRefused', {
            name: tooLong,
            reason: t('projectSecrets.longValue')
          })}
        </ErrorLine>
      )}
      {error && <ErrorLine>{error}</ErrorLine>}
      <div className="flex flex-wrap gap-1.5">
        <button
          type="submit"
          className="btn btn-primary btn-lg"
          disabled={busy || Object.keys(typed).length === 0}
        >
          {t('projectSecrets.save')}
        </button>
        <button
          type="button"
          className="btn btn-lg"
          disabled={busy}
          onClick={() => void run(() => answer(null), 'projectSecrets.card.failed')}
        >
          {t('projectSecrets.card.decline')}
        </button>
      </div>
      <p className="flex items-start gap-1.5 text-muted">
        <Lock aria-hidden="true" className="mt-0.5 size-[13px] shrink-0" />
        {t('projectSecrets.card.keep', { max: countLabel(MAX_SECRET_VALUE_CHARS) })}
      </p>
    </form>
  )
}

export function SecretRequests({
  sessionId,
  agent
}: {
  sessionId: string
  agent: string
}): React.JSX.Element {
  const [answers, setAnswers] = useState<SecretRequestAnswer[]>([])
  const { value: requests, error } = useLoaded(
    () => window.moly.readSecretRequests(),
    [],
    'projectSecrets.card.failed',
    (event, { set }) => {
      if (event.type === 'secret-requests') set(event.requests)
    }
  )
  const answer =
    (id: string): Answer =>
    async (values) =>
      setAnswers(await window.moly.resolveSecretRequest(id, values))
  const namesWith = (status: SecretRequestAnswer['status']): string[] =>
    answers.filter((answer) => answer.status === status).map(({ name }) => name)
  const saved = namesWith('saved')
  const declined = namesWith('declined')
  const [savedBefore, savedAfter] = pluralAround('projectSecrets.card.saved', saved.length, [
    'names'
  ])
  const [declinedBefore, declinedAfter] = tAround('projectSecrets.card.declined', ['names'])
  return (
    <>
      {error && <ErrorBanner message={error} />}
      {saved.length > 0 && (
        <p role="status" className="skills-note">
          <Check aria-hidden="true" />
          <span>
            {savedBefore}
            <b>{saved.join(', ')}</b>
            {savedAfter}
          </span>
        </p>
      )}
      {declined.length > 0 && (
        <p role="status" className="skills-note">
          <X aria-hidden="true" />
          <span>
            {declinedBefore}
            <b>{declined.join(', ')}</b>
            {declinedAfter}
          </span>
        </p>
      )}
      {answers.map(
        ({ name, status, message }) =>
          status === 'failed' && (
            <p key={name} role="alert" className="skills-note">
              <AlertCircle aria-hidden="true" />
              <span>{message ?? t('projectSecrets.card.failed')}</span>
            </p>
          )
      )}
      {(requests ?? [])
        .filter((request) => request.sessionId === sessionId)
        .map((request) => (
          <SecretRequestCard
            key={request.id}
            request={request}
            agent={agent}
            answer={answer(request.id)}
          />
        ))}
    </>
  )
}
