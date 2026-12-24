import { useState } from 'react'
import { AlertCircle, Check, Eye, Sparkles, X } from 'lucide-react'
import type { SkillRequest, SkillRequestStatus } from '../../../shared/types'
import { t } from '../strings/t'
import { ErrorBanner } from './ErrorBanner'
import { useAction, useLoaded } from './skills/hooks'

export function SkillRequestCard({
  request,
  agent
}: {
  request: SkillRequest
  agent: string
}): React.JSX.Element {
  const [reading, setReading] = useState(false)
  const { busy, error, run } = useAction()
  function decide(allow: boolean): Promise<void> {
    return run(
      () => window.moly.resolveSkillRequest(request.id, allow),
      'skillAccess.failedRequest'
    )
  }
  return (
    <div
      role="group"
      aria-label={t('skillAccess.wants', { agent })}
      className="card request-card skill-request"
    >
      <h4>
        <Sparkles />
        {t('skillAccess.wants', { agent })}
      </h4>
      <dl>
        <dt>{t('skillAccess.skill')}</dt>
        <dd>
          <b>{request.name}</b>
          {request.description && ` — ${request.description}`}
        </dd>
        <dt>{t('skillAccess.from')}</dt>
        <dd className="num">{request.source}</dd>
        <dt>{t('skillAccess.target')}</dt>
        <dd>{request.targetLabel}</dd>
      </dl>
      {error && <ErrorBanner message={error} />}
      <div className="skill-request-actions">
        <button
          type="button"
          className="btn btn-primary btn-lg"
          disabled={busy}
          onClick={() => void decide(true)}
        >
          {t('skillAccess.allow')}
        </button>
        <button
          type="button"
          className="btn btn-lg"
          disabled={busy}
          onClick={() => void decide(false)}
        >
          {t('skillAccess.deny')}
        </button>
        <button
          type="button"
          className="btn btn-ghost btn-lg"
          aria-expanded={reading}
          onClick={() => setReading(!reading)}
        >
          <Eye />
          {t('skillAccess.readSkill')}
        </button>
      </div>
      {reading && <pre className="skill-request-markdown">{request.markdown}</pre>}
    </div>
  )
}

export function SkillRequests({
  sessionId,
  agent
}: {
  sessionId: string
  agent: string
}): React.JSX.Element {
  const [result, setResult] = useState<{
    status: SkillRequestStatus
    name: string
    targetLabel: string | null
    message?: string
  } | null>(null)
  const { value: requests, error } = useLoaded(
    () => window.moly.readSkillRequests(),
    [],
    'skillAccess.failedRequest',
    (event, { set }) => {
      if (event.type === 'skill-request-result' && event.sessionId === sessionId) setResult(event)
      if (event.type === 'skill-requests') set(event.requests)
    }
  )
  return (
    <>
      {error && <ErrorBanner message={error} />}
      {result && (
        <p role={result.status === 'failed' ? 'alert' : 'status'} className="skills-note">
          {result.status === 'allowed' ? (
            <>
              <Check aria-hidden="true" />
              <span>
                <b>{result.name}</b>{' '}
                {t('skillAccess.allowedIn', { target: result.targetLabel ?? '' })}
              </span>
            </>
          ) : result.status === 'denied' ? (
            <>
              <X aria-hidden="true" />
              <span>{t('skillAccess.denied')}</span>
            </>
          ) : (
            <>
              <AlertCircle aria-hidden="true" />
              <span>{result.message ?? t('skillTools.failed')}</span>
            </>
          )}
        </p>
      )}
      {(requests ?? [])
        .filter((request) => request.sessionId === sessionId)
        .map((request) => (
          <SkillRequestCard key={request.id} request={request} agent={agent} />
        ))}
    </>
  )
}
