import { Settings, Sparkles } from 'lucide-react'
import type { AppState } from '../../../shared/types'
import { useAbout } from '../hooks'
import { currentSpace } from '../space-navigation'
import { openSettings, useMoly } from '../store'
import { t } from '../strings/t'
import { LimitsButton } from './LimitsButton'

export function SidebarFoot({ state }: { state: AppState }): React.JSX.Element {
  const view = useMoly((store) => store.settingsView)
  const space = useMoly((store) =>
    currentSpace(state, store.selectedSpaceId, store.selectedSessionId)
  )
  const about = useAbout()
  const inSettings = view !== null && view !== 'config'
  const onAbout = view === 'about' || view === 'changelog'
  return (
    <div className="sidebar-foot">
      <button
        type="button"
        className={`icon-btn ${view === 'config' ? 'is-selected' : ''}`}
        aria-label={t('config.title')}
        title={t('config.title')}
        onClick={() => openSettings('config')}
      >
        <Sparkles />
      </button>
      {space && <LimitsButton key={space.id} state={state} space={space} />}
      <button
        type="button"
        className={`icon-btn ${inSettings ? 'is-selected' : ''}`}
        aria-label={t('settings.title')}
        title={t('settings.title')}
        onClick={() => openSettings()}
      >
        <Settings />
      </button>
      {about && (
        <button
          type="button"
          className="sidebar-version"
          aria-label={t('settings.aboutVersion', { version: about.version })}
          aria-current={onAbout ? 'page' : undefined}
          title={t('settings.about')}
          onClick={() => openSettings('about')}
        >
          {t('settings.version', { version: about.version })}
        </button>
      )}
    </div>
  )
}
