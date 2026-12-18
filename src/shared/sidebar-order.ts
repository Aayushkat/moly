import type { AppState } from './types'

export const SIDEBAR_KINDS = ['spaces', 'projects', 'tasks', 'sessions'] as const
export type SidebarKind = (typeof SIDEBAR_KINDS)[number]
export type SidebarItem = { kind: SidebarKind; id: string }
export type SidebarPosition = 'before' | 'after'

export function sidebarItems<T extends readonly { id: string; sidebarOrder?: number }[]>(
  items: T
): T[number][] {
  return [...items].sort((a, b) => (a.sidebarOrder ?? Infinity) - (b.sidebarOrder ?? Infinity))
}

export function projectMovable(state: AppState, projectId: string): boolean {
  return !state.tasks.some((task) => task.projectId === projectId)
}

function sessionGroup(state: AppState, id: string): string | undefined {
  const session = state.sessions.find((session) => session.id === id)
  return !session || session.archivedAt || session.supersededBy ? undefined : 'active'
}

function sidebarParent(state: AppState, item: SidebarItem): string | null | undefined {
  switch (item.kind) {
    case 'spaces':
      return state.spaces.some(({ id }) => id === item.id) ? null : undefined
    case 'projects':
      return state.projects.find(({ id }) => id === item.id)?.spaceId
    case 'tasks':
      return state.tasks.find(({ id }) => id === item.id)?.projectId
    case 'sessions':
      return state.sessions.find(({ id }) => id === item.id)?.taskId
  }
}

export function sidebarDrop(
  state: AppState,
  source: SidebarItem,
  target: SidebarItem
): 'reorder' | 'move' | 'refused' | null {
  const parent = sidebarParent(state, source)
  const targetParent = sidebarParent(state, target)
  if (parent === undefined || targetParent === undefined) return null
  if (source.kind === 'projects' && target.kind === 'spaces' && parent !== target.id) {
    return projectMovable(state, source.id) ? 'move' : 'refused'
  }
  if (source.kind === 'sessions' && target.kind === 'sessions') {
    const group = sessionGroup(state, source.id)
    if (group === undefined || group !== sessionGroup(state, target.id)) return null
  }
  return source.kind === target.kind && source.id !== target.id && parent === targetParent
    ? 'reorder'
    : null
}

export type DropAxis = 'horizontal' | 'vertical'

export function dropPosition(
  rect: { left: number; top: number; width: number; height: number },
  point: { x: number; y: number },
  axis: DropAxis
): SidebarPosition {
  return (
    axis === 'horizontal'
      ? point.x <= rect.left + rect.width / 2
      : point.y <= rect.top + rect.height / 2
  )
    ? 'before'
    : 'after'
}
