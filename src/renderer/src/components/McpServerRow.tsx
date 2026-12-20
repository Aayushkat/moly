import {
  Check,
  ChevronDown,
  FolderGit2,
  Globe,
  KeyRound,
  Pencil,
  SquareTerminal,
  Trash2
} from 'lucide-react'
import { useId, useState, type ReactNode } from 'react'
import { givenToAgents } from '../../../shared/mcp-assignment'
import { sidebarItems } from '../../../shared/sidebar-order'
import type { AppState, McpServerConfig } from '../../../shared/types'
import { projectName } from '../board-model'
import { errorMessage } from '../format'
import { mcpServerView, type McpServerView } from '../mcp-server-view'
import { run, useMoly } from '../store'
import { plural, t } from '../strings/t'
import { McpForm } from './McpForm'
import { SecretPresence, Warning } from './SecretPresence'
import { SpaceMark } from './SpaceMark'

function Code({ children }: { children: ReactNode }): React.JSX.Element {
  return <code className="num rounded bg-fill px-1 py-px text-xs">{children}</code>
}

function commandLine(server: McpServerConfig): string {
  return server.transport === 'http'
    ? server.url
    : [server.command, ...(server.args ?? [])].join(' ')
}

function summary(reachesAgents: boolean, view: McpServerView): ReactNode {
  if (!reachesAgents) return t('mcp.notForAgents')
  if (view.missing > 0) return <Warning>{plural('mcp.secretsMissing', view.missing)}</Warning>
  return plural('mcp.spaceCount', view.spaces.length)
}

// Collapsing the row closes its form, as Cancel would.
export function McpServerRow({
  state,
  server,
  imported = false,
  editing,
  onEditing
}: {
  state: AppState
  server: McpServerConfig
  imported?: boolean
  editing: boolean
  onEditing: (editing: boolean) => void
}): React.JSX.Element {
  const bodyId = useId()
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const status = useMoly((store) => store.mcpSecrets[server.id])
  const readFailed = useMoly((store) => store.mcpSecretErrors[server.id] !== undefined)
  const view = mcpServerView(server, status, state.spaces, state.projects)
  const reachesAgents = givenToAgents(server)
  const Icon = server.transport === 'http' ? Globe : SquareTerminal
  // An open form forces its row open.
  const shown = open || editing
  const toggle = (): void => {
    if (editing) onEditing(false)
    setOpen(!shown)
  }
  const remove = (): void => {
    setBusy(true)
    setError(null)
    void window.moly
      .removeMcpServer(server.id)
      .catch((error: unknown) => setError(errorMessage(error)))
      .finally(() => setBusy(false))
  }
  return (
    <div>
      <button
        type="button"
        aria-expanded={shown}
        aria-controls={bodyId}
        className="flex min-h-[52px] w-full items-center gap-3 px-3.5 py-2.5 text-left hover:bg-fill focus-visible:outline-offset-[-2px]"
        onClick={toggle}
      >
        <span className="grid size-7 shrink-0 place-items-center rounded-[7px] bg-fill-2 text-fg-2">
          <Icon aria-hidden="true" className="size-4" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-2 font-medium">
            {server.name}
            {imported && (
              <span className="inline-flex items-center gap-1 rounded border border-line-strong px-1.5 text-[11px] font-normal text-fg-2">
                <Check aria-hidden="true" className="size-[11px]" />
                {t('mcp.import.tag')}
              </span>
            )}
          </span>
          <span className="num block truncate text-xs text-muted">{commandLine(server)}</span>
        </span>
        <span className="shrink-0 text-xs whitespace-nowrap text-muted">
          {summary(reachesAgents, view)}
        </span>
        <ChevronDown
          aria-hidden="true"
          className={`size-3.5 shrink-0 text-muted ${shown ? 'rotate-180' : ''}`}
        />
      </button>
      {shown && (
        <div id={bodyId} className="grid gap-3 pt-0.5 pr-3.5 pb-3.5 pl-[54px]">
          <dl className="grid grid-cols-[120px_minmax(0,1fr)] gap-x-3 gap-y-1.5 text-[12.5px]">
            <dt className="text-muted">{t('mcp.connection')}</dt>
            <dd>{t(server.transport === 'http' ? 'mcp.http' : 'mcp.stdioDetail')}</dd>
            {server.transport === 'http' ? (
              <>
                <dt className="text-muted">{t('mcp.address')}</dt>
                <dd className="break-all">
                  <Code>{server.url}</Code>
                </dd>
              </>
            ) : (
              <>
                <dt className="text-muted">{t('mcp.command')}</dt>
                <dd className="break-all">
                  <Code>{server.command}</Code>
                </dd>
                {server.args && server.args.length > 0 && (
                  <>
                    <dt className="text-muted">{t('mcp.arguments')}</dt>
                    <dd className="break-all">
                      <Code>{server.args.join(' ')}</Code>
                    </dd>
                  </>
                )}
              </>
            )}
            {reachesAgents && (
              <>
                <dt className="text-muted">{t('mcp.secrets')}</dt>
                <dd className="grid gap-1.5">
                  {view.secrets.length === 0
                    ? t('mcp.noSecrets')
                    : view.secrets.map((secret) => (
                        <div key={secret.name} className="flex flex-wrap items-center gap-2">
                          <KeyRound
                            aria-hidden="true"
                            className="size-[13px] shrink-0 text-muted"
                          />
                          <Code>{secret.name}</Code>
                          <SecretPresence stored={secret.stored} readFailed={readFailed} />
                          {secret.stored === false && (
                            <button
                              type="button"
                              className="btn"
                              aria-label={t('mcp.addSecretLabel', {
                                name: secret.name,
                                server: server.name
                              })}
                              disabled={busy}
                              onClick={() => onEditing(true)}
                            >
                              {t('mcp.addSecret')}
                            </button>
                          )}
                        </div>
                      ))}
                </dd>
                <dt className="text-muted">{t('mcp.usedIn')}</dt>
                <dd className="grid gap-1.5">
                  {sidebarItems(state.spaces).map((space) => {
                    const on = space.mcpServerIds.includes(server.id)
                    return (
                      <div key={space.id} className="flex items-center gap-2">
                        <SpaceMark space={space} />
                        <span className="min-w-0 truncate">{space.name}</span>
                        <button
                          type="button"
                          role="switch"
                          aria-checked={on}
                          aria-label={t('mcp.inSpace', { server: server.name, space: space.name })}
                          className="toggle ml-auto"
                          disabled={busy}
                          onClick={() =>
                            run(window.moly.assignMcpServer({ spaceId: space.id }, server.id, !on))
                          }
                        />
                      </div>
                    )
                  })}
                  {view.exceptions.map(({ project, on }) => (
                    <div key={project.id} className="flex items-center gap-2 text-xs text-muted">
                      <FolderGit2 aria-hidden="true" className="size-[13px] shrink-0" />
                      {t(on ? 'mcp.onInProject' : 'mcp.offInProject', {
                        project: projectName(state, project)
                      })}
                    </div>
                  ))}
                </dd>
              </>
            )}
          </dl>
          <div className="flex gap-1.5">
            {reachesAgents && (
              <button
                type="button"
                className="btn"
                aria-label={t('mcp.edit', { name: server.name })}
                disabled={busy}
                onClick={() => onEditing(true)}
              >
                <Pencil />
                {t('common.edit')}
              </button>
            )}
            <button
              type="button"
              className="btn"
              aria-label={t('mcp.remove', { name: server.name })}
              disabled={busy}
              onClick={remove}
            >
              <Trash2 />
              {t('common.remove')}
            </button>
          </div>
          {editing && (
            <McpForm
              server={server}
              onClose={() => {
                setOpen(true)
                onEditing(false)
              }}
            />
          )}
          {error && (
            <p role="alert" className="text-st-error">
              {error}
            </p>
          )}
        </div>
      )}
    </div>
  )
}
