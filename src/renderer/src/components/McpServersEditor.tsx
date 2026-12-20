import { CircleCheck, Download, Plus, TriangleAlert } from 'lucide-react'
import { useState } from 'react'
import type { AppState } from '../../../shared/types'
import { plural, t } from '../strings/t'
import { McpForm } from './McpForm'
import { McpImport, type McpImported } from './McpImport'
import { McpServerRow } from './McpServerRow'
import { Section } from './Section'

// One form at a time: a new server's, or one existing server's.
type Editing = { kind: 'new' } | { kind: 'server'; id: string } | null

// A check when everything imported is ready, a warning triangle when a server still needs a
// secret or nothing was imported.
function ImportResult({
  imported,
  onAddSecret
}: {
  imported: McpImported
  onAddSecret: (serverId: string) => void
}): React.JSX.Element {
  const pending = imported.servers.filter(({ missing }) => missing)
  const Icon = pending.length > 0 || imported.servers.length === 0 ? TriangleAlert : CircleCheck
  return (
    <div role="status" className="grid gap-1.5 rounded-md border border-line-strong px-3 py-2.5">
      <p className="flex items-center gap-2 font-semibold">
        <Icon aria-hidden="true" className="size-3.5 shrink-0" />
        {imported.servers.length > 0
          ? plural('mcp.import.done', imported.servers.length, { space: imported.spaceName })
          : t('mcp.import.nothing')}
      </p>
      {pending.map(({ id, name }) => (
        <div key={id} className="ml-[22px] flex flex-wrap items-center gap-2.5 text-xs text-muted">
          <span>{t('mcp.import.needsSecret', { name })}</span>
          <button
            type="button"
            className="btn"
            aria-label={t('mcp.import.addSecretFor', { name })}
            onClick={() => onAddSecret(id)}
          >
            {t('mcp.import.addSecret')}
          </button>
        </div>
      ))}
      {imported.skipped.map(({ key, name, reason }) => (
        <p key={key} className="ml-[22px] text-xs text-muted">
          {t('mcp.import.skipped', { name, reason })}
        </p>
      ))}
      {imported.servers.length > 0 && pending.length === 0 && (
        <p className="ml-[22px] text-xs text-muted">{t('mcp.import.ready')}</p>
      )}
    </div>
  )
}

export function McpServersEditor({ state }: { state: AppState }): React.JSX.Element {
  const [editing, setEditing] = useState<Editing>(null)
  const [importing, setImporting] = useState(false)
  const [imported, setImported] = useState<McpImported | null>(null)
  const fresh = new Set(imported?.servers.map(({ id }) => id))
  const finish = (result: McpImported): void => {
    setImporting(false)
    setImported(result)
    const fill = result.servers.find(({ missing }) => missing)
    if (fill) setEditing({ kind: 'server', id: fill.id })
  }
  return (
    <Section title={t('mcp.title')} lead={t('mcp.lead')}>
      {imported && (
        <ImportResult
          imported={imported}
          onAddSecret={(id) => setEditing({ kind: 'server', id })}
        />
      )}
      {state.mcpServers.length === 0 ? (
        <p className="text-xs text-muted">{t('mcp.empty')}</p>
      ) : (
        <div className="w-full divide-y divide-line rounded-[10px] border border-line">
          {state.mcpServers.map((server) => (
            <McpServerRow
              key={server.id}
              state={state}
              server={server}
              imported={fresh.has(server.id)}
              editing={editing?.kind === 'server' && editing.id === server.id}
              onEditing={(on) => setEditing(on ? { kind: 'server', id: server.id } : null)}
            />
          ))}
        </div>
      )}
      <div className="flex flex-wrap gap-1.5">
        <button type="button" className="btn" onClick={() => setEditing({ kind: 'new' })}>
          <Plus />
          {t('mcp.add')}
        </button>
        <button
          type="button"
          className="btn"
          onClick={() => {
            setImported(null)
            setImporting(true)
          }}
        >
          <Download />
          {t('mcp.import.open')}
        </button>
      </div>
      {editing?.kind === 'new' && <McpForm onClose={() => setEditing(null)} />}
      {importing && (
        <McpImport state={state} onImported={finish} onClose={() => setImporting(false)} />
      )}
    </Section>
  )
}
