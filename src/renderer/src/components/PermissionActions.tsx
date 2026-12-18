import { pickOptionId } from '../../../shared/permissions'
import type { PermissionRequest } from '../../../shared/types'
import { run } from '../store'
import { t } from '../strings/t'

// eslint-disable-next-line react-refresh/only-export-components
export function respondPermission(request: PermissionRequest, optionId: string | null): void {
  run(window.moly.respondPermission(request.requestId, optionId), request.sessionId)
}

export function PermissionActions({ request }: { request: PermissionRequest }): React.JSX.Element {
  return (
    <PermissionButtons
      request={request}
      respond={(optionId) => respondPermission(request, optionId)}
      keys
    />
  )
}

function PermissionButtons({
  request,
  respond,
  keys
}: {
  request: PermissionRequest
  respond: (optionId: string | null) => void
  keys: boolean
}): React.JSX.Element {
  const allow = pickOptionId(request.options, 'allow')
  const reject = pickOptionId(request.options, 'reject')
  return (
    <>
      {allow && (
        <button
          type="button"
          className="btn btn-primary"
          aria-keyshortcuts={keys ? t('permission.allowKey') : undefined}
          onClick={() => respond(allow)}
        >
          {t('board.allow')}
          {keys && <kbd aria-hidden="true">{t('permission.allowKey')}</kbd>}
        </button>
      )}
      <button
        type="button"
        className="btn"
        aria-keyshortcuts={keys ? t('permission.denyKey') : undefined}
        onClick={() => respond(reject)}
      >
        {t('board.deny')}
        {keys && <kbd aria-hidden="true">{t('permission.denyKey')}</kbd>}
      </button>
    </>
  )
}
