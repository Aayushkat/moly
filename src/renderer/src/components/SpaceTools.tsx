import { useEffect, useState } from 'react'
import { Box, ChevronRight, Globe, ListFilter, Orbit, SquareTerminal } from 'lucide-react'
import { givenToAgents } from '../../../shared/mcp-assignment'
import { spaceJiraAccount } from '../../../shared/jira'
import type { AppState, InstalledPlugin, PluginOverlay, Space } from '../../../shared/types'
import { errorMessage } from '../format'
import { openSettings, run } from '../store'
import { t } from '../strings/t'
import { Row, RowGroup } from './SettingRows'

// The space's own choice wins over what the plugin set enables, as at launch.
function pluginsOn(installed: InstalledPlugin[], overlay: PluginOverlay): number {
  return installed.filter(
    ({ id, enabledInBase }) =>
      overlay.enabled.includes(id) || (enabledInBase && !overlay.disabled.includes(id))
  ).length
}

type Listing = { installed: InstalledPlugin[] } | { error: string }

function PluginsRow({ space }: { space: Space }): React.JSX.Element {
  const [listing, setListing] = useState<Listing | null>(null)
  useEffect(() => {
    let active = true
    window.moly
      .listPlugins(space.id)
      .then((installed) => {
        if (active) setListing({ installed })
      })
      .catch((error: unknown) => {
        if (active) setListing({ error: errorMessage(error) })
      })
    return () => {
      active = false
    }
  }, [space.id])
  const line =
    listing === null ? (
      t('plugins.loading')
    ) : 'error' in listing ? (
      <span role="alert" className="text-st-error">
        {t('spaceTools.pluginsFailed', { error: listing.error })}
      </span>
    ) : listing.installed.length === 0 ? (
      t('spaceTools.pluginsNone')
    ) : (
      t('spaceTools.pluginsLine', {
        on: pluginsOn(listing.installed, space.plugins),
        total: listing.installed.length
      })
    )
  return (
    <Row icon={<Box />} name={t('plugins.title')} line={line}>
      <PageButton
        label={t('spaceTools.manage')}
        onClick={() => openSettings('plugins', space.id, null, null, 'push')}
      />
    </Row>
  )
}

function PageButton({ label, onClick }: { label: string; onClick: () => void }): React.JSX.Element {
  return (
    <button type="button" className="btn shrink-0" onClick={onClick}>
      {label}
      <ChevronRight aria-hidden="true" className="size-3.5" />
    </button>
  )
}

export function SpaceTools({ state, space }: { state: AppState; space: Space }): React.JSX.Element {
  const linear = state.linearAccounts.find(({ id }) => id === space.identity.linearAccountId)
  const jira = spaceJiraAccount(state, space.id)
  return (
    <RowGroup title={t('spaceTools.title')}>
      {state.mcpServers.length === 0 && (
        <Row name={t('mcp.empty')}>
          <PageButton
            label={t('mcp.manage')}
            onClick={() => openSettings('mcp', null, null, null, 'push')}
          />
        </Row>
      )}
      {state.mcpServers.map((server) => {
        const on = space.mcpServerIds.includes(server.id)
        const http = server.transport === 'http'
        return (
          <Row
            key={server.id}
            icon={http ? <Globe /> : <SquareTerminal />}
            name={server.name}
            line={t(http ? 'mcp.http' : 'mcp.stdioDetail')}
          >
            {givenToAgents(server) ? (
              <button
                type="button"
                role="switch"
                aria-checked={on}
                aria-label={server.name}
                className="toggle shrink-0"
                onClick={() =>
                  run(window.moly.assignMcpServer({ spaceId: space.id }, server.id, !on))
                }
              />
            ) : (
              <span className="text-xs text-muted">{t('mcp.notForAgents')}</span>
            )}
          </Row>
        )
      })}
      <PluginsRow key={`${space.id}:${space.configMode}`} space={space} />
      <Row
        icon={<Orbit />}
        name={t('linear.title')}
        line={
          linear
            ? t('spaceTools.connected', { account: linear.label })
            : t('spaceTools.notConnected')
        }
      >
        <PageButton
          label={t(linear ? 'spaceTools.prompts' : 'spaceTools.setUp')}
          onClick={() => openSettings('linear', space.id, null, null, 'push')}
        />
      </Row>
      <Row
        icon={<ListFilter />}
        name={t('jira.title')}
        line={
          jira ? t('spaceTools.connected', { account: jira.label }) : t('spaceTools.notConnected')
        }
      >
        <PageButton
          label={t(jira ? 'jira.filter.title' : 'spaceTools.setUp')}
          onClick={() => openSettings('jira', space.id, null, null, 'push')}
        />
      </Row>
    </RowGroup>
  )
}
