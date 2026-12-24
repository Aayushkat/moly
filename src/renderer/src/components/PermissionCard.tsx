import { molyScriptTool } from '../../../shared/moly-scripts'
import { Shield } from 'lucide-react'
import { useEffect } from 'react'
import { commandOf, pathsOf, pickOptionId } from '../../../shared/permissions'
import type { AgentKind, PermissionPolicy, PermissionRequest, Space } from '../../../shared/types'
import { dialogOpen, isTextEntry } from '../dom'
import { alwaysAllowLabel } from '../format'
import { optionForKey } from '../permission-keys'
import { openSettings, run } from '../store'
import { t } from '../strings/t'
import { StatusGlyph } from './StatusGlyph'

interface PermissionCardProps {
  request: PermissionRequest
  agent: string
  kind: AgentKind
  running?: PermissionPolicy
  policy: PermissionPolicy
  space: Space | null
  // Only one card on screen answers A and D.
  shortcuts: boolean
}

// Typing in the composer while this card is open denies the request and sends the text after it.
export function PermissionCard({
  request,
  agent,
  kind,
  policy,
  running,
  space,
  shortcuts
}: PermissionCardProps): React.JSX.Element {
  const [beforeSpace, afterSpace] = t('permission.spaceMode', {
    space: '\0',
    mode: t(`permissionModes.${policy}.name`)
  }).split('\0')
  const spaceName = !space || space.hidden ? t('permission.thisSpace') : space.name
  const command = commandOf(request)
  const paths = pathsOf(request)
  const allow = pickOptionId(request.options, 'allow')
  // Claude saves an always-rule to .claude/settings.local.json in the project's main checkout, so it
  // covers every task of the project; Codex saves it to its CODEX_HOME rules, for every session.
  const always = pickOptionId(request.options, 'allow_always')
  const reject = pickOptionId(request.options, 'reject')
  const alwaysPlain = t(`permission.alwaysAllowPlain.${kind}`)
  const alwaysTarget = molyScriptTool(request.toolCall ?? {}) ?? request.title
  const alwaysLabel = alwaysAllowLabel(kind, alwaysTarget)

  useEffect(() => {
    if (!shortcuts) return
    const onKey = (event: KeyboardEvent): void => {
      if (isTextEntry(event.target) || dialogOpen()) return
      const optionId = optionForKey(event, allow, reject)
      if (optionId === undefined) return
      event.preventDefault()
      run(window.moly.respondPermission(request.requestId, optionId), request.sessionId)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [shortcuts, allow, reject, request.requestId, request.sessionId])

  const respond = (optionId: string | null): void =>
    run(window.moly.respondPermission(request.requestId, optionId), request.sessionId)
  return (
    <div role="group" aria-label={t('permission.label')} className="card request-card">
      <div className="p-3">
        <div className={`flex items-center gap-2 ${request.helper ? '' : 'font-medium'}`}>
          <StatusGlyph state="waiting" />
          {request.helper ? (
            <HelperTitle name={request.helper.name} command={command !== null} />
          ) : (
            t(command !== null ? 'permission.runTitle' : 'permission.title', { agent })
          )}
        </div>
        {command !== null ? (
          <div className="well mt-2.5">
            <span aria-hidden="true" className="mr-2 text-muted select-none">
              {t('permission.prompt')}
            </span>
            {command}
          </div>
        ) : paths.length > 0 ? (
          <div className="well num mt-2.5 overflow-x-auto whitespace-pre">
            {paths.map((path) => (
              <div key={path}>{path}</div>
            ))}
          </div>
        ) : request.title ? (
          <p className="mt-2.5 text-fg-2">{request.title}</p>
        ) : null}
        <div className="mt-3 flex flex-wrap items-center gap-1.5">
          {allow && (
            <button
              type="button"
              className="btn btn-primary btn-lg"
              aria-keyshortcuts={shortcuts ? t('permission.allowKey') : undefined}
              onClick={() => respond(allow)}
            >
              {t('permission.allow')}
              {shortcuts && <kbd aria-hidden="true">{t('permission.allowKey')}</kbd>}
            </button>
          )}
          {always && (
            <button
              type="button"
              className="btn btn-lg max-w-[50%]"
              title={alwaysLabel}
              aria-label={alwaysLabel}
              onClick={() => respond(always)}
            >
              {alwaysPlain}
              {alwaysTarget && <span className="num truncate">{alwaysTarget}</span>}
            </button>
          )}
          <button
            type="button"
            className="btn btn-lg"
            aria-keyshortcuts={shortcuts ? t('permission.denyKey') : undefined}
            onClick={() => respond(reject)}
          >
            {t('permission.deny')}
            {shortcuts && <kbd aria-hidden="true">{t('permission.denyKey')}</kbd>}
          </button>
          {shortcuts && (
            <span className="ml-1.5 text-xs text-muted">{t('permission.hint', { agent })}</span>
          )}
        </div>
      </div>
      <div className="flex h-[30px] items-center gap-1.5 border-t border-line px-3 text-[11px] text-muted">
        <Shield className="lucide size-[13px] shrink-0" />
        <span className="flex min-w-0 whitespace-pre">
          {beforeSpace}
          <span className="truncate">{spaceName}</span>
          {afterSpace}
          {running && running !== policy && (
            <>
              <span className="sep">{'·'}</span>
              {t('permission.spaceModeRunning', { running: t(`permissionModes.${running}.name`) })}
            </>
          )}
          {space && (
            <>
              <span className="sep">{'·'}</span>
              <button
                type="button"
                className="link"
                onClick={() => openSettings('general', space.id)}
              >
                {t('permission.change')}
              </button>
            </>
          )}
        </span>
      </div>
    </div>
  )
}

function HelperTitle({ name, command }: { name: string; command: boolean }): React.JSX.Element {
  const [before, after] = t(command ? 'permission.helperRunTitle' : 'permission.helperTitle', {
    helper: '\0'
  }).split('\0')
  return (
    <span>
      {before}
      <b className="font-medium">{name}</b>
      {after}
    </span>
  )
}
