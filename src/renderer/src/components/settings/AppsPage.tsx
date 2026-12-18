import { Check, CircleOff, Plug, TriangleAlert } from 'lucide-react'
import { useState } from 'react'
import type { AppState, OutsideAppKind } from '../../../../shared/types'
import { t } from '../../strings/t'
import { Page } from '../Page'
import { Row, RowGroup } from '../SettingRows'

export function AppsPage({ state }: { state: AppState }): React.JSX.Element {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const { enabled } = state.outsideApps
  return (
    <Page title={t('apps.title')}>
      <RowGroup lead={t('apps.description')}>
        <Row
          icon={enabled ? <Check /> : <CircleOff />}
          name={t('apps.enable')}
          line={t(enabled ? 'apps.on' : 'apps.off')}
        >
          <button
            type="button"
            role="switch"
            aria-label={t('apps.enable')}
            aria-checked={enabled}
            className="toggle"
            disabled={busy}
            onClick={async () => {
              setBusy(true)
              setError('')
              try {
                await window.moly.setOutsideAppsEnabled(!enabled)
              } catch {
                setError(t('apps.saveFailed'))
              } finally {
                setBusy(false)
              }
            }}
          />
        </Row>
      </RowGroup>
      {error && (
        <p role="alert" className="mt-3 flex items-center gap-2 text-xs">
          <TriangleAlert className="size-4" />
          {error}
        </p>
      )}
      {enabled ? <Connections state={state} /> : <ConnectionList state={state} />}
    </Page>
  )
}

function Connections({ state }: { state: AppState }): React.JSX.Element {
  const [spaceId, setSpaceId] = useState(state.spaces[0]?.id ?? '')
  const [ready, setReady] = useState<{ id: string; snippet: string; kind: OutsideAppKind } | null>(
    null
  )
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [copied, setCopied] = useState(false)
  const chosen = state.spaces.some((space) => space.id === spaceId)
    ? spaceId
    : (state.spaces[0]?.id ?? '')
  async function connect(kind: OutsideAppKind): Promise<void> {
    setBusy(true)
    setError('')
    setCopied(false)
    try {
      const result = await window.moly.connectOutsideApp(kind, chosen)
      setReady({ ...result, kind })
    } catch {
      setError(t('apps.connectFailed'))
    } finally {
      setBusy(false)
    }
  }
  const visibleReady =
    ready && state.outsideApps.connections.some(({ id }) => id === ready.id) ? ready : null
  return (
    <>
      <div className="mt-5 space-y-3">
        {state.spaces.length > 1 && (
          <label className="flex items-center gap-3 text-xs">
            {t('apps.space')}
            <select
              className="input min-w-0 max-w-full"
              value={chosen}
              disabled={busy || !!visibleReady}
              onChange={(event) => setSpaceId(event.target.value)}
            >
              {state.spaces.map((space) => (
                <option key={space.id} value={space.id}>
                  {space.name}
                </option>
              ))}
            </select>
          </label>
        )}
        {!chosen && <p className="text-xs text-muted">{t('apps.noSpaces')}</p>}
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            className="btn"
            disabled={busy || !chosen || !!visibleReady}
            onClick={() => void connect('claude')}
          >
            {t('apps.connectClaude')}
          </button>
          <button
            type="button"
            className="btn"
            disabled={busy || !chosen || !!visibleReady}
            onClick={() => void connect('chatgpt')}
          >
            {t('apps.connectChatgpt')}
          </button>
        </div>
        {busy && (
          <p role="status" className="text-xs text-muted">
            {t('apps.working')}
          </p>
        )}
        {visibleReady && (
          <section
            aria-label={t('apps.ready')}
            className="space-y-3 rounded-[10px] border border-line p-3.5"
          >
            <h2 className="flex items-center gap-2 text-[13px] font-medium">
              <Check className="size-4" />
              {t('apps.ready')}
            </h2>
            <p className="text-xs leading-[18px]">
              {t(
                visibleReady.kind === 'claude'
                  ? 'apps.claudeInstructions'
                  : 'apps.chatgptInstructions'
              )}
            </p>
            <p className="text-xs leading-[18px] text-muted">{t('apps.once')}</p>
            <pre
              className="max-h-80 overflow-auto whitespace-pre-wrap break-all rounded-md bg-fill p-3 text-xs"
              tabIndex={0}
            >
              {visibleReady.snippet}
            </pre>
            <div className="flex gap-2">
              <button
                type="button"
                className="btn"
                onClick={async () => {
                  setError('')
                  try {
                    await navigator.clipboard.writeText(visibleReady.snippet)
                    setCopied(true)
                  } catch {
                    setError(t('apps.copyFailed'))
                  }
                }}
              >
                {t(copied ? 'apps.copied' : 'apps.copy')}
              </button>
              <button
                type="button"
                className="btn"
                onClick={() => {
                  setReady(null)
                  setCopied(false)
                  setError('')
                }}
              >
                {t('apps.dismiss')}
              </button>
            </div>
          </section>
        )}
        {error && (
          <p role="alert" className="flex items-center gap-2 text-xs">
            <TriangleAlert className="size-4" />
            {error}
          </p>
        )}
      </div>
      <ConnectionList
        state={state}
        onDisconnect={(id) => {
          if (ready?.id === id) setReady(null)
        }}
      />
    </>
  )
}

function ConnectionList({
  state,
  onDisconnect
}: {
  state: AppState
  onDisconnect?: (id: string) => void
}): React.JSX.Element {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  return (
    <>
      <RowGroup title={t('apps.connections')}>
        {state.outsideApps.connections.length === 0 && (
          <Row icon={<Plug />} name={t('apps.empty')} />
        )}
        {state.outsideApps.connections.map((connection) => (
          <Row
            key={connection.id}
            icon={<Plug />}
            name={connection.label}
            line={
              <>
                {state.spaces.find(({ id }) => id === connection.spaceId)?.name ??
                  t('apps.disconnectedSpace')}{' '}
                ·{' '}
                {connection.lastCalledAt
                  ? t('apps.lastCalled', {
                      time: new Date(connection.lastCalledAt).toLocaleString()
                    })
                  : t('apps.never')}
              </>
            }
          >
            <button
              type="button"
              className="btn"
              disabled={busy}
              aria-label={`${t('apps.disconnect')} ${connection.label}`}
              onClick={async () => {
                setBusy(true)
                setError('')
                try {
                  await window.moly.disconnectOutsideApp(connection.id)
                  onDisconnect?.(connection.id)
                } catch {
                  setError(t('apps.disconnectFailed'))
                } finally {
                  setBusy(false)
                }
              }}
            >
              {t('apps.disconnect')}
            </button>
          </Row>
        ))}
      </RowGroup>
      {error && (
        <p role="alert" className="mt-3 flex items-center gap-2 text-xs">
          <TriangleAlert className="size-4" />
          {error}
        </p>
      )}
    </>
  )
}
