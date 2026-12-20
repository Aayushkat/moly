import { useId, useState, type FormEvent } from 'react'
import { DEFAULT_MCP_HEADER_NAME, type McpServerConfig } from '../../../shared/types'
import { isAuthorizationHeader, mcpServerInput, type McpFormState } from '../mcp-form'
import { errorMessage } from '../format'
import { useMoly } from '../store'
import { t } from '../strings/t'
import { SecretPresence } from './SecretPresence'

export function McpForm({
  server,
  onClose
}: {
  server?: McpServerConfig
  onClose: () => void
}): React.JSX.Element {
  const formId = useId()
  const [draft, setDraft] = useState<McpFormState>({
    id: server?.id,
    name: server?.name ?? '',
    transport: server?.transport ?? 'http',
    url: server?.transport === 'http' ? server.url : '',
    command: server?.transport === 'stdio' ? server.command : '',
    args: server?.transport === 'stdio' ? (server.args ?? []) : [],
    headerName:
      server?.transport === 'http'
        ? (server.headerName ?? DEFAULT_MCP_HEADER_NAME)
        : DEFAULT_MCP_HEADER_NAME
  })
  const [header, setHeader] = useState('')
  const [env, setEnv] = useState(() =>
    Object.keys(server?.transport === 'stdio' ? (server.envSecretRefs ?? {}) : {}).map((name) => ({
      name,
      value: '',
      stored: true
    }))
  )
  const status = useMoly((store) => (server ? store.mcpSecrets[server.id] : undefined))
  const readError = useMoly((store) => (server ? store.mcpSecretErrors[server.id] : undefined))
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const submit = async (event: FormEvent): Promise<void> => {
    event.preventDefault()
    if (busy) return
    setBusy(true)
    setError(null)
    try {
      await window.moly.saveMcpServer({
        server: mcpServerInput(draft),
        secrets:
          draft.transport === 'http'
            ? { header }
            : { env: Object.fromEntries(env.map(({ name, value }) => [name, value])) }
      })
      onClose()
    } catch (error) {
      setError(errorMessage(error))
    } finally {
      setBusy(false)
    }
  }
  const presence = (stored: boolean | null | undefined): React.JSX.Element => (
    <SecretPresence stored={status ? stored === true : null} readFailed={readError !== undefined} />
  )
  const shownError = error ?? readError
  return (
    <form className="grid w-full gap-3" onSubmit={(event) => void submit(event)}>
      <fieldset
        disabled={busy}
        className="grid grid-cols-[120px_minmax(0,1fr)] items-center gap-x-3 gap-y-2"
      >
        <label htmlFor={`${formId}-name`} className="text-xs text-muted">
          {t('mcp.name')}
        </label>
        <input
          id={`${formId}-name`}
          autoFocus
          required
          className="input"
          value={draft.name}
          onChange={(event) => setDraft({ ...draft, name: event.target.value })}
        />
        <label htmlFor={`${formId}-transport`} className="text-xs text-muted">
          {t('mcp.transport')}
        </label>
        <select
          id={`${formId}-transport`}
          className="input w-auto justify-self-start"
          value={draft.transport}
          onChange={(event) =>
            setDraft({ ...draft, transport: event.target.value === 'http' ? 'http' : 'stdio' })
          }
        >
          <option value="http">{t('mcp.http')}</option>
          <option value="stdio">{t('mcp.stdio')}</option>
        </select>
        {draft.transport === 'http' ? (
          <>
            <label htmlFor={`${formId}-url`} className="text-xs text-muted">
              {t('mcp.url')}
            </label>
            <input
              id={`${formId}-url`}
              required
              className="input"
              value={draft.url}
              onChange={(event) => setDraft({ ...draft, url: event.target.value })}
            />
            <label htmlFor={`${formId}-headerName`} className="text-xs text-muted">
              {t('mcp.headerName')}
            </label>
            <input
              id={`${formId}-headerName`}
              className="input"
              value={draft.headerName}
              onChange={(event) => setDraft({ ...draft, headerName: event.target.value })}
            />
            <label htmlFor={`${formId}-header`} className="text-xs text-muted">
              {t('mcp.header')}
            </label>
            <div className="grid gap-2">
              <input
                id={`${formId}-header`}
                className="input"
                type="password"
                autoComplete="new-password"
                value={header}
                onChange={(event) => setHeader(event.target.value)}
              />
              {isAuthorizationHeader(draft.headerName) && (
                <p className="text-xs text-muted">{t('mcp.authorizationHint')}</p>
              )}
              {server?.transport === 'http' && server.headerSecretRef && (
                <>
                  <p className="text-xs">{presence(status?.header)}</p>
                  <p className="text-xs text-muted">{t('mcp.keepSecret')}</p>
                </>
              )}
            </div>
          </>
        ) : (
          <>
            <label htmlFor={`${formId}-command`} className="text-xs text-muted">
              {t('mcp.command')}
            </label>
            <input
              id={`${formId}-command`}
              required
              className="input"
              value={draft.command}
              onChange={(event) => setDraft({ ...draft, command: event.target.value })}
            />
            <label htmlFor={`${formId}-args`} className="text-xs text-muted">
              {t('mcp.args')}
            </label>
            <textarea
              id={`${formId}-args`}
              rows={3}
              className="input h-auto py-1.5"
              value={draft.args?.join('\n')}
              onChange={(event) =>
                setDraft({
                  ...draft,
                  args: event.target.value ? event.target.value.split('\n') : []
                })
              }
            />
            <span id={`${formId}-env`} className="text-xs text-muted">
              {t('mcp.env')}
            </span>
            <div role="group" aria-labelledby={`${formId}-env`} className="grid gap-2">
              {env.map((row, index) => (
                <div key={index} className="flex items-center gap-2">
                  <input
                    required
                    readOnly={row.stored}
                    className="input min-w-0 flex-1"
                    aria-label={t('mcp.envName')}
                    value={row.name}
                    onChange={(event) =>
                      setEnv(
                        env.map((item, i) =>
                          i === index ? { ...item, name: event.target.value } : item
                        )
                      )
                    }
                  />
                  <input
                    className="input min-w-0 flex-1"
                    aria-label={t('mcp.envValue')}
                    type="password"
                    autoComplete="new-password"
                    value={row.value}
                    onChange={(event) =>
                      setEnv(
                        env.map((item, i) =>
                          i === index ? { ...item, value: event.target.value } : item
                        )
                      )
                    }
                  />
                  {row.stored && <span className="text-xs">{presence(status?.env[row.name])}</span>}
                </div>
              ))}
              {env.some(({ stored }) => stored) && (
                <p className="text-xs text-muted">{t('mcp.keepSecret')}</p>
              )}
              <button
                type="button"
                className="btn justify-self-start"
                onClick={() => setEnv([...env, { name: '', value: '', stored: false }])}
              >
                {t('mcp.addEnv')}
              </button>
            </div>
          </>
        )}
        <div className="col-start-2 flex gap-2">
          <button className="btn">{t('mcp.save')}</button>
          <button type="button" className="btn" onClick={onClose}>
            {t('common.cancel')}
          </button>
        </div>
      </fieldset>
      {shownError && (
        <p role="alert" className="text-st-error">
          {shownError}
        </p>
      )}
    </form>
  )
}
