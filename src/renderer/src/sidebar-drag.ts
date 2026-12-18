import { createContext, useState, type DragEvent, type HTMLAttributes } from 'react'
import {
  dropPosition,
  type DropAxis,
  sidebarDrop,
  type SidebarItem,
  type SidebarPosition
} from '../../shared/sidebar-order'
import type { AppState } from '../../shared/types'
import { run } from './store'

type Landing = { item: SidebarItem; position: SidebarPosition | 'move' | 'refused' }
type RowProps = HTMLAttributes<HTMLElement> & {
  'data-sidebar-id': string
  'data-drop'?: Landing['position']
}
export const SidebarDragContext = createContext<(item: SidebarItem, axis?: DropAxis) => RowProps>(
  (item) => ({
    'data-sidebar-id': item.id
  })
)

export function useSidebarDragProvider(
  state: AppState
): (item: SidebarItem, axis?: DropAxis) => RowProps {
  const [source, setSource] = useState<SidebarItem | null>(null)
  const [landing, setLanding] = useState<Landing | null>(null)
  const clear = (): void => {
    setSource(null)
    setLanding(null)
  }
  const row = (item: SidebarItem, axis: DropAxis = 'vertical'): RowProps => {
    const action = source && sidebarDrop(state, source, item)
    const position =
      landing?.item.kind === item.kind && landing.item.id === item.id ? landing.position : undefined
    const locate = (event: DragEvent<HTMLElement>): SidebarPosition => {
      const row = event.currentTarget.querySelector(':scope > .side-row') ?? event.currentTarget
      const rect = row.getBoundingClientRect()
      return dropPosition(rect, { x: event.clientX, y: event.clientY }, axis)
    }
    return {
      'data-sidebar-id': item.id,
      'data-drop': position,
      draggable: true,
      onDragStart: (event) => {
        if (
          event.target instanceof Element &&
          (event.target.closest('input, textarea') ||
            (item.kind !== 'spaces' && event.target.closest('[role="menu"]')))
        ) {
          event.preventDefault()
          return
        }
        event.stopPropagation()
        event.dataTransfer.effectAllowed = 'move'
        setSource(item)
        setLanding(null)
      },
      onDragOver: (event) => {
        event.stopPropagation()
        if (!action) {
          if (landing) setLanding(null)
          return
        }
        if (action !== 'refused') {
          event.preventDefault()
          event.dataTransfer.dropEffect = 'move'
        }
        const next = action === 'reorder' ? locate(event) : action
        if (
          landing?.item.kind !== item.kind ||
          landing.item.id !== item.id ||
          landing.position !== next
        )
          setLanding({ item, position: next })
      },
      onDragLeave: (event) => {
        if (
          !(event.relatedTarget instanceof Node) ||
          !event.currentTarget.contains(event.relatedTarget)
        )
          setLanding(null)
      },
      onDrop: (event) => {
        event.stopPropagation()
        if (source && (action === 'move' || action === 'reorder')) {
          event.preventDefault()
          run(
            action === 'move'
              ? window.moly.moveProject(source.id, item.id)
              : window.moly.reorderSidebar(source.kind, source.id, item.id, locate(event))
          )
        }
        clear()
      },
      onDragEnd: clear
    }
  }
  return row
}
