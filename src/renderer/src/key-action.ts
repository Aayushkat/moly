import {
  SHORTCUT_ACTIONS,
  isSpaceAction,
  type SpaceShortcut,
  spaceShortcut,
  shortcutFromKey,
  type ShortcutAction,
  type Shortcuts
} from '../../shared/shortcuts'
import type { Platform } from '../../shared/platform'
import { sidebarItems } from '../../shared/sidebar-order'
import type { Space } from '../../shared/types'

type KeyAction =
  { action: 'space'; spaceId: string } | { action: Exclude<ShortcutAction, SpaceShortcut> }

export function keyAction(
  bindings: Shortcuts,
  spaces: Space[],
  event: Parameters<typeof shortcutFromKey>[0],
  platform: Platform
): KeyAction | null {
  const binding = shortcutFromKey(event, platform)
  const action = SHORTCUT_ACTIONS.find((key) => bindings[key] === binding)
  if (!action) return null
  if (!isSpaceAction(action)) return { action }
  const space = sidebarItems(spaces).find((_, index) => spaceShortcut(bindings, index) === binding)
  return space ? { action: 'space', spaceId: space.id } : null
}
