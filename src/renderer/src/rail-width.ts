import type { Platform } from '../../shared/platform'

const WINDOW_BUTTONS_RAIL_WIDTH = 84
const RAIL_WIDTH = 64
export const SIDEBAR_WIDTH = 248

export function sidebarColumn(collapsed: boolean, fullScreen: boolean, platform: Platform): number {
  if (!collapsed) return SIDEBAR_WIDTH
  return fullScreen || platform === 'windows' ? RAIL_WIDTH : WINDOW_BUTTONS_RAIL_WIDTH
}

export function titleSpacerWidth(fullScreen: boolean, platform: Platform): number {
  if (platform === 'windows') return RAIL_WIDTH
  return fullScreen ? 0 : WINDOW_BUTTONS_RAIL_WIDTH
}
