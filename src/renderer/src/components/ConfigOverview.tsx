import { useEffect, useState } from 'react'
import { ChevronRight } from 'lucide-react'
import {
  CONFIG_VENDORS,
  type ConfigItem,
  type ConfigKind,
  type ConfigScope,
  type ConfigVendor,
  type MolyApi
} from '../../../shared/types'
import { failure } from '../format'
import { t } from '../strings/t'
import { ErrorBanner } from './ErrorBanner'
import { TwoTabs } from './TwoTabs'
import { scopeKey } from './skills/view-model'

type ScopeEntry = Awaited<ReturnType<MolyApi['listConfigScopes']>>[number]

export function ConfigOverview(): React.JSX.Element {
  const [scopes, setScopes] = useState<ScopeEntry[]>([])
  const [scope, setScope] = useState<ConfigScope>({ kind: 'base' })
  const [vendor, setVendor] = useState<ConfigVendor>('claude')
  const [error, setError] = useState<string | null>(null)
  const [revision, setRevision] = useState(0)
  useEffect(() => {
    let active = true
    window.moly.listConfigScopes().then(
      (scopes) => {
        if (active) {
          setScopes(scopes)
          setError(null)
        }
      },
      (error: unknown) => {
        if (active) setError(failure(error, t('config.loadFailed')))
      }
    )
    return () => {
      active = false
    }
  }, [revision])
  return (
    <section aria-label={t('skills.agentConfig')} className="flex min-h-0 flex-1 flex-col">
      <div className="flex px-6 py-3">
        <TwoTabs
          label={t('config.vendors')}
          idPrefix="config-tab"
          controls="config-panel"
          options={CONFIG_VENDORS}
          value={vendor}
          onChange={setVendor}
          render={(choice) => t(`vendor.${choice}`)}
        />
      </div>
      {error && <ErrorBanner message={error} onRetry={() => setRevision((value) => value + 1)} />}
      <div className="flex min-h-0 flex-1">
        <nav
          aria-label={t('config.scopes')}
          className="w-[212px] flex-none overflow-auto overflow-x-hidden border-r border-line py-3"
        >
          {scopes.map((entry) => {
            const selected = scopeKey(scope) === scopeKey(entry.scope)
            return (
              <button
                key={scopeKey(entry.scope)}
                type="button"
                aria-current={selected ? 'page' : undefined}
                className={`side-row row ${selected ? 'is-selected' : ''}`}
                onClick={() => setScope(entry.scope)}
              >
                <span className="truncate">{entry.label}</span>
              </button>
            )
          })}
        </nav>
        <ConfigContents key={`${vendor}:${scopeKey(scope)}`} scope={scope} vendor={vendor} />
      </div>
    </section>
  )
}

function ConfigContents({
  scope,
  vendor
}: {
  scope: ConfigScope
  vendor: ConfigVendor
}): React.JSX.Element {
  const [items, setItems] = useState<ConfigItem[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [revision, setRevision] = useState(0)
  useEffect(() => {
    let active = true
    window.moly.readConfig(scope, vendor).then(
      (items) => {
        if (active) {
          setItems(items)
          setError(null)
        }
      },
      (error: unknown) => {
        if (active) setError(failure(error, t('config.loadFailed')))
      }
    )
    return () => {
      active = false
    }
  }, [scope, vendor, revision])
  const groups: ConfigKind[] = [
    'agent',
    'command',
    'plugin',
    'hook',
    'mcp',
    'setting',
    vendor === 'claude' ? 'claudemd' : 'agentsmd'
  ]
  return (
    <div
      id="config-panel"
      role="tabpanel"
      aria-labelledby={`config-tab-${vendor}`}
      tabIndex={0}
      className="min-w-0 flex-1 overflow-auto px-6 py-4"
    >
      <div className="mx-auto w-full max-w-[960px]">
        {error ? (
          <ErrorBanner message={error} onRetry={() => setRevision((value) => value + 1)} />
        ) : items === null ? (
          <p role="status" className="text-xs text-muted">
            {t('config.loading')}
          </p>
        ) : !items.some((item) => item.pluginId === null && groups.includes(item.kind)) ? (
          <p className="text-xs text-muted">{t('config.empty')}</p>
        ) : (
          groups.map((kind) => {
            const rows = items.filter((item) => item.kind === kind && item.pluginId === null)
            if (rows.length === 0) return null
            return (
              <section
                key={kind}
                aria-label={t(`config.groups.${kind}`)}
                className="border-t border-line pt-4 pb-5 first:border-t-0 first:pt-0"
              >
                <h2 className="mb-2 text-xs font-semibold text-fg-2">
                  {t(`config.groups.${kind}`)}
                </h2>
                {rows.map((item) =>
                  kind === 'plugin' && !item.error ? (
                    <details key={item.id} className="group py-3">
                      <summary className="cursor-pointer list-none text-sm [&::-webkit-details-marker]:hidden">
                        <span className="flex items-center gap-2">
                          <ChevronRight
                            size={14}
                            strokeWidth={1.5}
                            aria-hidden="true"
                            className="flex-none text-muted group-open:rotate-90"
                          />
                          <span>{item.name}</span>
                          {item.enabled !== null && (
                            <span className="ml-2 text-xs text-muted">
                              {t(item.enabled ? 'config.enabled' : 'config.disabled')}
                            </span>
                          )}
                        </span>
                        <span className="mt-1 block text-xs text-muted">
                          {t('config.pluginNote')}
                        </span>
                      </summary>
                      <ConfigRow item={item} />
                      <div className="pl-4">
                        {items
                          .filter((inner) => inner.pluginId === item.name)
                          .map((inner) => (
                            <ConfigRow key={inner.id} item={inner} />
                          ))}
                      </div>
                    </details>
                  ) : (
                    <ConfigRow key={item.id} item={item} />
                  )
                )}
              </section>
            )
          })
        )}
      </div>
    </div>
  )
}

function ConfigRow({ item }: { item: ConfigItem }): React.JSX.Element {
  return (
    <article className="min-w-0 py-3">
      {item.kind !== 'claudemd' && item.kind !== 'agentsmd' && (
        <h3 className="text-sm font-medium [overflow-wrap:anywhere]">{item.name}</h3>
      )}
      {item.description && (
        <p className="mt-1 text-xs text-fg-2 [overflow-wrap:anywhere]">{item.description}</p>
      )}
      <p className="num mt-1 text-xs text-muted [overflow-wrap:anywhere]">{item.path}</p>
      {item.error && (
        <p role="alert" className="mt-2 text-xs text-st-error">
          {item.error}
        </p>
      )}
      {item.detail && (
        <pre className="mt-2 max-h-72 overflow-auto whitespace-pre-wrap text-xs text-fg-2 [overflow-wrap:anywhere]">
          {item.detail}
        </pre>
      )}
    </article>
  )
}
