import type { Menu, MenuItemConstructorOptions, Tray } from 'electron'
import { plural, t } from '../renderer/src/strings/t'

export interface TrayActions {
  open: () => void
  openSettings: () => void
  safeReload: () => void
  quit: () => void
}

export type TrayLike = Pick<Tray, 'setToolTip' | 'setContextMenu' | 'destroy' | 'isDestroyed'> & {
  on(event: 'click', listener: () => void): unknown
}

export interface AppTray {
  setWaiting: (count: number) => void
  /** Builds the menu and tooltip again in the current language. */
  relabel: () => void
  dispose: () => void
}

export function trayMenu(actions: TrayActions): MenuItemConstructorOptions[] {
  return [
    { label: t('tray.open'), click: actions.open },
    { label: t('settings.title'), click: actions.openSettings },
    { label: t('menu.safeReload'), click: actions.safeReload },
    { type: 'separator' },
    { label: t('tray.quit'), click: actions.quit }
  ]
}

export function trayTooltip(waiting: number): string {
  return waiting ? plural('tray.waiting', waiting) : t('app.name')
}

// Windows has no Dock, so the notification-area icon is the way back to a closed window.
export function startTray(deps: {
  create: () => TrayLike
  buildMenu: (template: MenuItemConstructorOptions[]) => Menu
  actions: TrayActions
}): AppTray {
  const tray = deps.create()
  let waiting = 0
  const label = (): void => {
    tray.setContextMenu(deps.buildMenu(trayMenu(deps.actions)))
    tray.setToolTip(trayTooltip(waiting))
  }
  label()
  tray.on('click', deps.actions.open)
  return {
    setWaiting: (count) => {
      waiting = count
      if (!tray.isDestroyed()) tray.setToolTip(trayTooltip(count))
    },
    relabel: () => {
      if (!tray.isDestroyed()) label()
    },
    dispose: () => {
      if (!tray.isDestroyed()) tray.destroy()
    }
  }
}
