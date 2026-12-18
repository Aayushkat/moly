import type { AppState, Project, Space } from '../../../shared/types'
import { givenToAgents, projectUsesMcpServer } from '../../../shared/mcp-assignment'
import { openSettings, run } from '../store'
import { t } from '../strings/t'
import { Section } from './Section'

export function McpAssignments({
  state,
  space,
  project
}: {
  state: AppState
  space: Space
  project: Project
}): React.JSX.Element {
  return (
    <Section title={t('mcp.inUse')} lead={t('mcp.projectLead')}>
      <div className="w-full">
        {state.mcpServers.length === 0 && (
          <p className="text-xs text-muted">{t('mcp.noServers')}</p>
        )}
        {state.mcpServers.map((server) => {
          const reachesAgents = givenToAgents(server)
          const inSpace = space.mcpServerIds.includes(server.id)
          const on = projectUsesMcpServer(space, project, server.id)
          return (
            <div
              key={server.id}
              className="flex min-h-10 items-center gap-2 border-b border-line last:border-b-0"
            >
              <div className="flex min-w-0 flex-col py-1.5">
                <span className="font-medium">{server.name}</span>
                {reachesAgents && on !== inSpace && (
                  <span className="text-xs text-muted">{t('mcp.projectChoice')}</span>
                )}
              </div>
              {reachesAgents ? (
                <button
                  type="button"
                  role="switch"
                  aria-checked={on}
                  aria-label={server.name}
                  className="toggle ml-auto shrink-0"
                  onClick={() =>
                    run(window.moly.assignMcpServer({ projectId: project.id }, server.id, !on))
                  }
                />
              ) : (
                <span className="ml-auto text-xs text-muted">{t('mcp.notForAgents')}</span>
              )}
            </div>
          )
        })}
      </div>
      <button
        type="button"
        className="btn justify-self-start"
        onClick={() => openSettings('mcp', null, null, null, 'push')}
      >
        {t('mcp.manage')}
      </button>
    </Section>
  )
}
