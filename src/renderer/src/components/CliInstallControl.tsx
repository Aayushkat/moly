import { ChevronRight } from 'lucide-react'
import type { AgentKind } from '../../../shared/types'
import { cliStatus, type CliStatus } from '../cli-install-view'
import { currentPlatform } from '../platform'
import { run, useMoly } from '../store'
import { t } from '../strings/t'
import { StatusGlyph } from './StatusGlyph'

// One agent CLI's status line, with Install on Windows when it is missing and Retry after a failed install.
export function CliInstallControl({ agent }: { agent: AgentKind }): React.JSX.Element {
  const check = useMoly((store) => store.cliCheck)
  const install = useMoly((store) => store.cliInstalls[agent])
  const status = cliStatus(agent, check, install, currentPlatform())
  const start = (): void => run(window.moly.installCli(agent))
  return (
    <div className="text-xs leading-[18px] text-muted">
      <div className="flex min-h-[26px] items-center gap-2">
        <StatusLine status={status} />
        {((status.kind === 'missing' && status.installable) || status.kind === 'failed') && (
          <button type="button" className="btn ml-auto" onClick={start}>
            {t(status.kind === 'failed' ? 'cliInstall.retry' : 'cliInstall.install')}
          </button>
        )}
      </div>
      {status.kind === 'failed' && (
        <InstallDetails output={status.output} folders={status.folders} />
      )}
    </div>
  )
}

// The install line, then the action Install was for once the CLI is found.
export function CliInstallThen({
  agent,
  label,
  onFound
}: {
  agent: AgentKind
  label: string
  onFound: () => void
}): React.JSX.Element {
  const found = useMoly((store) => store.cliCheck?.current[agent] != null)
  return (
    <div className="grid gap-1.5">
      <CliInstallControl agent={agent} />
      {found && (
        <button type="button" className="btn justify-self-start" onClick={onFound}>
          {label}
        </button>
      )}
    </div>
  )
}

function StatusLine({ status }: { status: CliStatus }): React.JSX.Element | null {
  switch (status.kind) {
    case 'unknown':
      return null
    case 'version':
      return <span className="text-fg">{status.version}</span>
    case 'missing':
      return <span>{t('settings.cliMissing')}</span>
    case 'installing':
      return (
        <span role="status" className="flex items-center gap-1.5">
          <StatusGlyph state="running" />
          {t('cliInstall.installing')}
        </span>
      )
    case 'unreadable':
      return <Problem text={status.reason} />
    case 'failed':
      return <Problem text={t('cliInstall.failed', { reason: status.reason })} alert />
  }
}

function Problem({ text, alert = false }: { text: string; alert?: boolean }): React.JSX.Element {
  return (
    <span role={alert ? 'alert' : undefined} className="flex min-w-0 items-start gap-1.5">
      <span className="mt-0.5">
        <StatusGlyph state="error" />
      </span>
      <span className="text-fg [overflow-wrap:anywhere]">{text}</span>
    </span>
  )
}

function InstallDetails({
  output,
  folders
}: {
  output: string
  folders: string[]
}): React.JSX.Element {
  return (
    <details className="group mt-1">
      <summary className="inline-flex cursor-pointer list-none items-center gap-1 hover:text-fg [&::-webkit-details-marker]:hidden">
        <ChevronRight
          size={14}
          strokeWidth={1.5}
          aria-hidden="true"
          className="flex-none group-open:rotate-90"
        />
        {t('cliInstall.details')}
      </summary>
      <div className="mt-1.5 grid gap-2">
        <section>
          <h3 className="font-medium">{t('cliInstall.output')}</h3>
          {output === '' ? (
            <p>{t('cliInstall.noOutput')}</p>
          ) : (
            <pre className="mt-1 max-h-60 overflow-auto rounded-md bg-fill p-2 font-mono text-[11px] whitespace-pre-wrap text-fg [overflow-wrap:anywhere]">
              {output}
            </pre>
          )}
        </section>
        {folders.length > 0 && (
          <section>
            <h3 className="font-medium">{t('cliInstall.folders')}</h3>
            <ul className="mt-1 font-mono text-[11px] [overflow-wrap:anywhere]">
              {folders.map((folder) => (
                <li key={folder}>{folder}</li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </details>
  )
}
