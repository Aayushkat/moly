import { openPalette } from '../store'
import { shortcutTooltip } from '../shortcut-tooltip'
import { PanelLeft, Search } from 'lucide-react'
import { projectOfSession } from '../../../shared/sessions'
import type { AppState } from '../../../shared/types'
import { railShown, toggleSidebar, useMoly } from '../store'
import { SIDEBAR_WIDTH, titleSpacerWidth } from '../rail-width'
import { t } from '../strings/t'
import { BoardTitle } from './BoardTitle'
import { SessionHeader } from './SessionHeader'
import { SessionTitle } from './SessionTitle'
import { SettingsTitle } from './SettingsTitle'
import { WindowMenu } from './WindowMenu'
import { currentPlatform } from '../platform'

export function TitleBar({ state }: { state: AppState }): React.JSX.Element {
  const fullScreen = useMoly((store) => store.fullScreen)
  const selectedSessionId = useMoly((store) => store.selectedSessionId)
  const settingsView = useMoly((store) => store.settingsView)
  const emptySpaceId = useMoly((store) => store.emptySpaceId)
  const rail = railShown(state, settingsView)
  const session = state.sessions.find(({ id }) => id === selectedSessionId)
  const task = state.tasks.find(({ id }) => id === session?.taskId)
  const project = projectOfSession(state, session)
  const platform = currentPlatform()
  const windows = platform === 'windows'
  return (
    <header className="title-bar relative z-20 col-span-2 flex min-w-0 items-center">
      {rail ? (
        <div
          className="flex h-full flex-none items-center justify-center"
          style={{ width: titleSpacerWidth(fullScreen, platform) }}
        >
          {windows && <WindowMenu />}
        </div>
      ) : (
        <div
          className="flex h-full flex-none items-center justify-end px-2.5"
          style={{ width: SIDEBAR_WIDTH }}
        >
          {windows && (
            <div className="mr-auto">
              <WindowMenu />
            </div>
          )}
          <button
            type="button"
            className="icon-btn"
            aria-label={t('sidebar.search')}
            title={shortcutTooltip(t('sidebar.search'), state.settings.shortcuts.palette)}
            onClick={() => openPalette()}
          >
            <Search />
          </button>
          {!settingsView && (
            <button
              type="button"
              className="icon-btn"
              aria-label={t('sidebar.collapse')}
              title={shortcutTooltip(t('sidebar.collapse'), state.settings.shortcuts.sidebar)}
              onClick={toggleSidebar}
            >
              <PanelLeft />
            </button>
          )}
        </div>
      )}
      <div className="working-title title-content flex min-w-0 flex-1 items-center gap-3 border-b border-line pl-6">
        <div className="flex min-w-0 flex-1 items-center gap-3">
          {settingsView ? (
            <SettingsTitle state={state} />
          ) : session && task ? (
            <>
              <SessionTitle key={session.id} session={session} task={task} />
              <SessionHeader
                key={`header:${session.id}`}
                session={session}
                project={project ?? null}
                orchestratorProjectId={task.orchestratorHome ? project?.id : undefined}
              />
            </>
          ) : (
            <BoardTitle
              shortcuts={state.settings.shortcuts}
              spaces={state.spaces}
              spaceName={state.spaces.find(({ id }) => id === emptySpaceId)?.name}
            />
          )}
        </div>
      </div>
    </header>
  )
}
