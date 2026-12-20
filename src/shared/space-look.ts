import type { Space } from './types'

export const SPACE_NAME_MAX_CHARS = 40
export const SPACE_ICONS = [
  'briefcase',
  'paw',
  'rocket',
  'flask',
  'leaf',
  'star',
  'heart',
  'home',
  'code',
  'book',
  'music',
  'camera',
  'globe',
  'bolt',
  'coffee',
  'game',
  'palette',
  'shield',
  'cloud',
  'moon',
  'sun',
  'diamond',
  'anchor',
  'flag'
] as const
export type SpaceIcon = (typeof SPACE_ICONS)[number]
export const DEFAULT_SPACE_ICON: SpaceIcon = 'rocket'
export const SPACE_COLOR_INDICES = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9] as const
export const SPACE_COLOR_SLOTS = SPACE_COLOR_INDICES.length
export type SpaceColor = (typeof SPACE_COLOR_INDICES)[number]
export type SpaceLookValue = Pick<Space, 'icon' | 'color'>
export function firstSpaceColor(spaces: readonly { color: number }[]): number {
  const available = SPACE_COLOR_INDICES.find(
    (color) => !spaces.some((space) => space.color === color)
  )
  return available ?? 0
}
export function validSpaceColor(value: unknown): value is SpaceColor {
  return (
    typeof value === 'number' && Number.isInteger(value) && value >= 0 && value < SPACE_COLOR_SLOTS
  )
}
export function validSpaceIcon(value: unknown): value is SpaceIcon {
  return typeof value === 'string' && SPACE_ICONS.some((icon) => icon === value)
}
