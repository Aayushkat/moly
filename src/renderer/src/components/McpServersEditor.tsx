import { Plus } from 'lucide-react'
import { useState } from 'react'
import type { AppState } from '../../../shared/types'
import { t } from '../strings/t'
import { McpForm } from './McpForm'
import { McpServerRow } from './McpServerRow'
import { Section } from './Section'

// One form at a time: a new server's, or one existing server's.
type Editing = { kind: 'new' } | { kind: 'server'; id: string } | null

export function McpServersEditor({ state }: { state: AppState }): React.JSX.Element {
  const [editing, setEditing] = useState<Editing>(null)
  return (
    <Section title={t('mcp.title')} lead={t('mcp.lead')}>
      {state.mcpServers.length === 0 ? (
        <p className="text-xs text-muted">{t('mcp.empty')}</p>
      ) : (
        <div className="w-full divide-y divide-line rounded-[10px] border border-line">
          {state.mcpServers.map((server) => (
            <McpServerRow
              key={server.id}
              state={state}
              server={server}
              editing={editing?.kind === 'server' && editing.id === server.id}
              onEditing={(on) => setEditing(on ? { kind: 'server', id: server.id } : null)}
            />
          ))}
        </div>
      )}
      <button
        type="button"
        className="btn justify-self-start"
        onClick={() => setEditing({ kind: 'new' })}
      >
        <Plus />
        {t('mcp.add')}
      </button>
      {editing?.kind === 'new' && <McpForm onClose={() => setEditing(null)} />}
    </Section>
  )
}
