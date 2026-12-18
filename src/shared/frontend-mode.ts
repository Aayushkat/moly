import type { FileChange } from './checkpoint'
import type { AppState, PromptImage } from './types'

export const PICKER_MODES = ['element', 'draw-arrow', 'draw-outline'] as const
export type PickerMode = (typeof PICKER_MODES)[number]

export interface Size {
  width: number
  height: number
}

// CSS pixels in the page's viewport.
export interface Box {
  x: number
  y: number
  width: number
  height: number
}

export const COUNTED_FREEZE_SKIPS = ['cross-origin-stylesheet', 'iframe', 'hover-rule'] as const

export type FreezeSkip =
  | { kind: (typeof COUNTED_FREEZE_SKIPS)[number]; count: number }
  | { kind: 'timer-driven-animation' }

export interface FreezeReport {
  animations: number
  videos: number
  hoverRules: number
  skipped: FreezeSkip[]
}

export interface Point {
  x: number
  y: number
}

// Document coordinates.
export type Shape = { type: 'arrow'; from: Point; to: Point } | { type: 'outline'; rect: Box }

export interface ElementInfo {
  tag: string
  id: string | null
  classes: string[]
  text: string
  box: Box
  styles: {
    color: string
    backgroundColor: string
    fontSize: string
    fontFamily: string
    display: string
    position: string
  }
  selector: string
  // Nearest named components first, at most three.
  components: string[]
}

export interface SourceView {
  // Relative to the task's worktree.
  file: string
  line: number
  via: 'react' | 'svelte' | 'vue'
  verified: boolean
}

export type Shared = { component: string; places: number } | 'unknown' | null

export interface Located {
  source: SourceView | null
  // Why there is no source; null while it is being resolved.
  note: string | null
  shared: Shared
  producerCount: number
}

export interface ElementTarget {
  element: ElementInfo
  located: Located
}

export type PinTarget =
  | { kind: 'element'; elements: ElementTarget[] }
  | { kind: 'area'; container: ElementTarget; summary: string[] }
  | {
      kind: 'page'
      route: string
      title: string
      component: string | null
      page: ElementTarget | null
      tree: string[]
    }

export function pinElements(target: PinTarget): ElementTarget[] {
  switch (target.kind) {
    case 'element':
      return target.elements
    case 'area':
      return [target.container]
    case 'page':
      return target.page ? [target.page] : []
  }
}

export interface PinView {
  id: string
  n: number
  target: PinTarget
  onPage: boolean
  // An area pin has a crop of its container, a page pin a snapshot of the view.
  crop: boolean
  drawings: number
}

export interface PinsState {
  sessionId: string
  open: boolean
  picker: PickerMode | null
  frozen: FreezeReport | null
  pins: PinView[]
  activePinId: string | null
  notice: string | null
}

export const MAX_PINS = 30
export const MAX_PIN_ELEMENTS = 5

export const MAX_BATCH_PINS = 10
export const MAX_NOTE_CHARS = 2_000

export interface BatchInput {
  pins: { pinId: string; note: string; images: PromptImage[] }[]
}

export const FRONTEND_BATCH_OPEN = '<frontend-batch>'

export function hasFrontendWork(state: AppState, sessionId: string): boolean {
  return (
    state.sessions.some((session) => session.id === sessionId && session.frontend) ||
    state.pendingPrompts.some(
      (prompt) => prompt.sessionId === sessionId && prompt.text.startsWith(FRONTEND_BATCH_OPEN)
    ) ||
    state.frontendTurns.some((turn) => turn.sessionId === sessionId && turn.endedAt === null)
  )
}

export const MAX_TURN_FILES = 200
export const MAX_TURNS_PER_TASK = 20

export interface FrontendTurn {
  id: string
  taskId: string
  sessionId: string
  startedAt: string
  endedAt: string | null
  // Manifest ids in the task's checkpoint directory.
  before: string
  after: string | null
  files: FileChange[]
  tooMany: number | null
  notCovered: string[]
  // Labels of the sessions that wrote to the task during the batch.
  overlap: string[]
  reply: string
  stopReason: string | null
  error: string | null
  revertedAt: string | null
}
