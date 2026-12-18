import type { AppState, MolyEvent, ResolvedTheme, Settings, SettingsPatch } from '../shared/types'
import type { StateStore } from './store'

interface ThemeDeps {
  store: StateStore
  emit: (event: MolyEvent) => void
  native: {
    themeSource: Settings['appearance']
    readonly shouldUseDarkColors: boolean
    on(event: 'updated', cb: () => void): unknown
    removeListener(event: 'updated', cb: () => void): unknown
  }
}

export class ThemeService {
  private current: ResolvedTheme
  private readonly emitIfChanged = (): void => {
    const resolved = this.resolved()
    if (resolved === this.current) return
    this.current = resolved
    this.deps.emit({ type: 'theme', resolved })
  }

  constructor(private readonly deps: ThemeDeps) {
    deps.native.themeSource = deps.store.get().settings.appearance
    this.current = this.resolved()
    deps.native.on('updated', this.emitIfChanged)
  }

  resolved(): ResolvedTheme {
    const { native } = this.deps
    return native.themeSource === 'system'
      ? native.shouldUseDarkColors
        ? 'dark'
        : 'light'
      : native.themeSource
  }

  updateSettings(patch: SettingsPatch): AppState {
    const state = this.deps.store.update((draft) => {
      const { switching, notifications, ...rest } = patch
      Object.assign(draft.settings, rest)
      Object.assign(draft.settings.switching, switching)
      Object.assign(draft.settings.notifications, notifications)
    })
    this.deps.native.themeSource = state.settings.appearance
    this.emitIfChanged()
    return state
  }

  dispose(): void {
    this.deps.native.removeListener('updated', this.emitIfChanged)
  }
}
