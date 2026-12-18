import {
  sidebarDrop,
  sidebarItems,
  type SidebarKind,
  type SidebarPosition
} from '../shared/sidebar-order'
import type { AppState } from '../shared/types'
import { t } from '../renderer/src/strings/t'

export function reorderSidebar(
  draft: AppState,
  kind: SidebarKind,
  id: string,
  targetId: string,
  position: SidebarPosition
): void {
  if (sidebarDrop(draft, { kind, id }, { kind, id: targetId }) !== 'reorder') {
    throw new Error(t('sidebar.reorderRefused'))
  }
  const items: { id: string; sidebarOrder?: number }[] = draft[kind]
  const siblings = sidebarItems(
    items.filter(
      (item) =>
        item.id === id || sidebarDrop(draft, { kind, id }, { kind, id: item.id }) === 'reorder'
    )
  )
  const [source] = siblings.splice(
    siblings.findIndex((item) => item.id === id),
    1
  )
  if (!source) throw new Error(t('sidebar.reorderRefused'))
  const index = siblings.findIndex((item) => item.id === targetId)
  siblings.splice(index + (position === 'after' ? 1 : 0), 0, source)
  siblings.forEach((item, order) => {
    item.sidebarOrder = order
  })
}
