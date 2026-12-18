import { useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { sidebarItems } from '../../shared/sidebar-order'
import type { AppState } from '../../shared/types'
import { dialogOpen } from './dom'
import { SIDEBAR_WIDTH } from './rail-width'
import { SPACE_SWITCH_MS, spaceSwitchTransition } from './space-switch-motion'
import { select, selectSpace } from './store'

const RELEASE_DELAY_MS = 160
const SETTLE_DURATION_MS = 180
const LINE_HEIGHT = 16
const MAX_BOUNCE = 32
const BOUNCE_RESISTANCE = 2
const FLICK_MIN_DISTANCE = 40
const FLICK_MIN_SPEED = 1
const FRAME_MS = 16
const LIFT_OFF_FADES = 6
const FADE_GAP_MS = 25
const PULL_LIMIT_SHARE = 0.5
const MIN_ENTRY_SHARE = 0.25

export interface Swipe {
  phase: 'idle' | 'drag' | 'tail'
  distance: number
  last: number
  start: number
  end: number
  at: number
  fades: number
  fadeSum: number
}

export const IDLE_SWIPE: Swipe = {
  phase: 'idle',
  distance: 0,
  last: 0,
  start: 0,
  end: 0,
  at: 0,
  fades: 0,
  fadeSum: 0
}

export interface SwipeStep {
  swipe: Swipe
  began: boolean
  lifted: boolean
}

// WheelEvent exposes no finger phase. Momentum decays steadily at frame rate while a finger jitters
// in short runs and pauses, so lift-off is confirmed by LIFT_OFF_FADES consecutive shrinking events,
// each at most FADE_GAP_MS after the previous; until then they move the panel like any finger event
// and are taken back out of the distance once they prove to be the tail.
export function swipeStep(swipe: Swipe, delta: number, now: number): SwipeStep {
  const sameSide = Math.sign(delta) === Math.sign(swipe.last)
  const fading = sameSide && Math.abs(delta) < Math.abs(swipe.last) && now - swipe.at <= FADE_GAP_MS
  if (
    swipe.phase === 'tail' &&
    now - swipe.at <= RELEASE_DELAY_MS &&
    sameSide &&
    Math.abs(delta) <= Math.abs(swipe.last)
  )
    return { swipe: { ...swipe, last: delta, at: now }, began: false, lifted: false }
  if (swipe.phase === 'drag') {
    if (!fading)
      return {
        swipe: {
          ...swipe,
          distance: swipe.distance + delta,
          last: delta,
          end: now,
          at: now,
          fades: 0,
          fadeSum: 0
        },
        began: false,
        lifted: false
      }
    const fades = swipe.fades + 1
    const fadeSum = swipe.fadeSum + delta
    if (fades < LIFT_OFF_FADES)
      return {
        swipe: { ...swipe, distance: swipe.distance + delta, last: delta, at: now, fades, fadeSum },
        began: false,
        lifted: false
      }
    return {
      swipe: {
        ...swipe,
        phase: 'tail',
        distance: swipe.distance - swipe.fadeSum,
        last: delta,
        at: now,
        fades: 0,
        fadeSum: 0
      },
      began: false,
      lifted: true
    }
  }
  return {
    swipe: {
      ...IDLE_SWIPE,
      phase: 'drag',
      distance: delta,
      last: delta,
      start: now,
      end: now,
      at: now
    },
    began: true,
    lifted: false
  }
}

export function swipeTarget(
  index: number,
  count: number,
  distance: number,
  width: number,
  duration: number
): number {
  const travelled = Math.abs(distance)
  const flick =
    travelled >= FLICK_MIN_DISTANCE && travelled / Math.max(duration, FRAME_MS) >= FLICK_MIN_SPEED
  if (travelled <= width / 2 && !flick) return index
  return Math.max(0, Math.min(count - 1, index + Math.sign(distance)))
}

// Approaches the limit without reaching it, so part of the current space always stays in view.
function pull(travelled: number, width: number): number {
  const limit = width * PULL_LIMIT_SHARE
  return (limit * travelled) / (limit + travelled)
}

export function swipeOffset(index: number, count: number, distance: number, width: number): number {
  const edge = (index === 0 && distance < 0) || (index === count - 1 && distance > 0)
  return edge
    ? -Math.sign(distance) * Math.min(MAX_BOUNCE, Math.sqrt(Math.abs(distance)) * BOUNCE_RESISTANCE)
    : -Math.sign(distance) * pull(Math.abs(distance), width)
}

// The next space enters from the side the swipe went toward, mirroring the current space's pull,
// so the switching frame shows about as much of a space as the frame before it.
export function swipeEntryOffset(distance: number, width: number): number {
  return Math.sign(distance) * Math.max(width * MIN_ENTRY_SHARE, pull(Math.abs(distance), width))
}

function place(panel: HTMLElement, offset: number | null, transition: string): void {
  panel.style.transition = transition
  panel.style.transform = offset === null ? 'none' : `translateX(${offset}px)`
}

export function useSidebarSwipe(
  state: AppState,
  spaceId: string | undefined
): { ref: RefObject<HTMLElement | null>; moving: boolean } {
  const ref = useRef<HTMLElement>(null)
  const swipe = useRef<Swipe>(IDLE_SWIPE)
  const entry = useRef<number | null>(null)
  const order = ['', ...sidebarItems(state.spaces).map(({ id }) => id)]
  const orderKey = order.join(',')
  const [moving, setMoving] = useState(false)
  useLayoutEffect(() => {
    const sidebar = ref.current
    const panel = sidebar?.firstElementChild
    if (!sidebar || !(panel instanceof HTMLElement)) return
    const ids = orderKey.split(',')
    const index = Math.max(0, ids.indexOf(spaceId ?? ''))
    let timer: ReturnType<typeof setTimeout> | undefined
    let landing: ReturnType<typeof setTimeout> | undefined
    if (entry.current !== null) {
      setMoving(true)
      place(panel, entry.current, 'none')
      void panel.offsetWidth
      place(panel, null, spaceSwitchTransition('transform'))
      entry.current = null
      landing = setTimeout(() => setMoving(false), SPACE_SWITCH_MS)
    }
    const decide = (): void => {
      const { distance, end, start } = swipe.current
      const width = sidebar.clientWidth || SIDEBAR_WIDTH
      const next = swipeTarget(index, ids.length, distance, width, end - start)
      setMoving(false)
      if (next === index) {
        place(panel, null, `transform ${SETTLE_DURATION_MS}ms ease-out`)
        return
      }
      entry.current = swipeEntryOffset(distance, width)
      if (next === 0) select(null)
      else selectSpace(ids[next])
    }
    const wheel = (event: WheelEvent): void => {
      if (event.ctrlKey || event.metaKey || dialogOpen()) return
      const row = event.target instanceof Element ? event.target.closest('.space-tabs') : null
      if (row && row.scrollWidth > row.clientWidth) return
      if (Math.abs(event.deltaX) <= Math.abs(event.deltaY)) return
      event.preventDefault()
      const width = sidebar.clientWidth || SIDEBAR_WIDTH
      const delta =
        event.deltaX * (event.deltaMode === 1 ? LINE_HEIGHT : event.deltaMode === 2 ? width : 1)
      const step = swipeStep(swipe.current, delta, Date.now())
      swipe.current = step.swipe
      clearTimeout(timer)
      if (step.began) {
        entry.current = null
        clearTimeout(landing)
        setMoving(true)
      }
      if (step.swipe.phase === 'tail' && !step.lifted) return
      if (step.lifted) {
        decide()
        return
      }
      place(panel, swipeOffset(index, ids.length, step.swipe.distance, width), 'none')
      timer = setTimeout(() => {
        decide()
        swipe.current = IDLE_SWIPE
      }, RELEASE_DELAY_MS)
    }
    sidebar.addEventListener('wheel', wheel, { passive: false })
    return () => {
      sidebar.removeEventListener('wheel', wheel)
      clearTimeout(timer)
      clearTimeout(landing)
      if (swipe.current.phase === 'drag') swipe.current = IDLE_SWIPE
      place(panel, null, 'none')
      setMoving(false)
    }
  }, [orderKey, spaceId, state.settings.sidebarCollapsed])
  return { ref, moving }
}
