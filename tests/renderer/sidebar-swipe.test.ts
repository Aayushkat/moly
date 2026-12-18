// @vitest-environment jsdom
import { Profiler, act, createElement } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { defaultState } from '../../src/main/store'
import { addProject, createSpace } from '../../src/main/spaces'
import { Sidebar } from '../../src/renderer/src/components/Sidebar'
import {
  IDLE_SWIPE,
  swipeEntryOffset,
  swipeOffset,
  swipeStep,
  swipeTarget,
  type Swipe
} from '../../src/renderer/src/sidebar-swipe-model'
import { SPACE_SWITCH_MS, spaceSwitchTransition } from '../../src/renderer/src/space-switch-motion'
import { sessionOf, taskOf } from '../fixtures/session'
import { select, selectSpace, useMoly } from '../../src/renderer/src/store'
import { mockMoly, render, stubResizeObserver, stubScrollIntoView } from '../fixtures/dom'

beforeEach(() => {
  vi.useFakeTimers()
  useMoly.setState(useMoly.getInitialState(), true)
  mockMoly({ openSession: async () => {}, getOptions: async () => [] })
  stubResizeObserver()
  stubScrollIntoView()
})
afterEach(() => vi.useRealTimers())

function setup(
  index = 0,
  onRender: () => void = () => {}
): ReturnType<typeof render> & { sidebar: HTMLElement; ids: string[] } {
  const state = defaultState()
  createSpace(state, 'Second')
  createSpace(state, 'Third')
  for (const space of state.spaces) {
    const project = addProject(state, `/repo/${space.id}`, space.id)
    state.tasks.push(taskOf(space.id, { projectId: project.id }))
    state.sessions.push(sessionOf(space.id, { taskId: space.id }))
  }
  const ids = state.spaces.map(({ id }) => id)
  useMoly.setState({ state, selectedSpaceId: ids[index], selectedSessionId: ids[index] })
  const view = render(
    createElement(Profiler, { id: 'sidebar', onRender }, createElement(Sidebar, { state }))
  )
  const sidebar = view.container.querySelector('nav')
  if (!sidebar) throw new Error('Missing sidebar')
  Object.defineProperty(sidebar, 'clientWidth', { value: 248 })
  return { ...view, sidebar, ids }
}
function wheel(target: EventTarget, deltaX: number, deltaY = 0): WheelEvent {
  const event = new WheelEvent('wheel', { deltaX, deltaY, bubbles: true, cancelable: true })
  act(() => target.dispatchEvent(event))
  return event
}
function fingers(target: EventTarget, deltas: number[], gap = 16): void {
  for (const delta of deltas) {
    wheel(target, delta)
    act(() => vi.advanceTimersByTime(gap))
  }
}
function panelOf(sidebar: HTMLElement): HTMLElement {
  if (!(sidebar.firstElementChild instanceof HTMLElement)) throw new Error('Missing panel')
  return sidebar.firstElementChild
}
function offsetOf(sidebar: HTMLElement): number {
  const match = /^translateX\((-?[\d.]+)px\)$/.exec(panelOf(sidebar).style.transform)
  if (!match) throw new Error(`Panel is not offset: ${panelOf(sidebar).style.transform}`)
  return Number(match[1])
}
const sum = (deltas: number[]): number => deltas.reduce((total, delta) => total + delta, 0)
interface Replay {
  liftedAt: number | null
  distance: number
  target: number
}
function replay(trace: [number, number][], index = 1, count = 3, width = 248): Replay {
  let swipe: Swipe = IDLE_SWIPE
  let liftedAt: number | null = null
  for (const [at, delta] of trace) {
    const step = swipeStep(swipe, delta, at)
    swipe = step.swipe
    if (step.lifted) {
      liftedAt = at
      break
    }
  }
  return {
    liftedAt,
    distance: swipe.distance,
    target: swipeTarget(index, count, swipe.distance, width, swipe.end - swipe.start)
  }
}
function release(): void {
  act(() => vi.advanceTimersByTime(160))
}

it('follows fingers, keeps the current space at halfway, and switches one neighbour past halfway', () => {
  const { sidebar, ids } = setup()
  expect(wheel(sidebar, 31).defaultPrevented).toBe(true)
  fingers(sidebar, [31, 31, 31], 100)
  expect(offsetOf(sidebar)).toBeCloseTo(swipeOffset(1, 4, 124, 248))
  expect(useMoly.getState().selectedSpaceId).toBe(ids[0])
  release()
  expect(panelOf(sidebar).style.transform).toBe('none')
  expect(useMoly.getState().selectedSpaceId).toBe(ids[0])
  wheel(sidebar, 80)
  wheel(sidebar, 80)
  release()
  expect(useMoly.getState().selectedSpaceId).toBe(ids[1])
  wheel(sidebar, -160)
  release()
  expect(useMoly.getState().selectedSpaceId).toBe(ids[0])
})

it('lets an overflowing space-tab row scroll even at its edge, but switches over a fitting row', () => {
  const { container, sidebar, ids } = setup()
  const row = container.querySelector('.space-tabs')
  if (!row) throw new Error('Missing tabs')
  Object.defineProperty(row, 'scrollWidth', { configurable: true, value: 500 })
  Object.defineProperty(row, 'clientWidth', { value: 248 })
  expect(wheel(row, 200).defaultPrevented).toBe(false)
  release()
  expect(useMoly.getState().selectedSpaceId).toBe(ids[0])
  expect(panelOf(sidebar).style.transform).toBe('')
  Object.defineProperty(row, 'scrollWidth', { value: 248 })
  wheel(row, 200)
  release()
  expect(useMoly.getState().selectedSpaceId).toBe(ids[1])
})

it.each(['chat', 'browser', 'board'])(
  'leaves %s swipes and normal vertical scrolling untouched',
  (name) => {
    const { container, sidebar, ids } = setup()
    const content = document.createElement('main')
    content.dataset.testid = name
    container.append(content)
    expect(wheel(content, 500).defaultPrevented).toBe(false)
    expect(wheel(sidebar, 10, 100).defaultPrevented).toBe(false)
    release()
    expect(useMoly.getState().selectedSpaceId).toBe(ids[0])
  }
)

it.each([-1, 2])(
  'bounces at edge %s without wrapping and cleans up listeners and pending release',
  (index) => {
    const { sidebar, ids, unmount } = setup(Math.max(0, index))
    if (index === -1) act(() => select(null))
    const distance = index === -1 ? -400 : 400
    wheel(sidebar, distance)
    expect(Math.abs(parseFloat(panelOf(sidebar).style.transform.slice(11)))).toBeLessThanOrEqual(32)
    release()
    expect(useMoly.getState().selectedSpaceId).toBe(ids[Math.max(0, index)])
    expect(panelOf(sidebar).style.transition).toContain('180ms')
    expect(panelOf(sidebar).style.transform).toBe('none')
    wheel(sidebar, -distance)
    unmount()
    release()
    expect(useMoly.getState().selectedSpaceId).toBe(ids[Math.max(0, index)])
    expect(wheel(sidebar, -distance).defaultPrevented).toBe(false)
  }
)

it('bounds large swipes to one neighbour and bounces at an edge', () => {
  expect(swipeTarget(1, 3, 999, 248, 400)).toBe(2)
  expect(swipeTarget(0, 3, -999, 248, 400)).toBe(0)
  expect(swipeTarget(2, 3, 999, 248, 400)).toBe(2)
  expect(swipeOffset(0, 3, -60, 248)).toBeGreaterThan(0)
  expect(swipeOffset(0, 3, -999, 248)).toBeLessThanOrEqual(32)
})

it('cancels an unfinished gesture when selection changes', () => {
  const { sidebar, ids } = setup()
  wheel(sidebar, 200)
  act(() => useMoly.setState({ selectedSpaceId: ids[2], selectedSessionId: ids[2] }))
  expect(panelOf(sidebar).style.transform).toBe('none')
  release()
  expect(useMoly.getState().selectedSpaceId).toBe(ids[2])
})

it.each([false, true])(
  'keeps popovers unclipped and viewport positioned at rest (collapsed: %s)',
  (collapsed) => {
    const { container, rerender } = setup()
    const state = useMoly.getState().state
    if (!state) throw new Error('Missing state')
    rerender(
      createElement(Sidebar, {
        state: { ...state, settings: { ...state.settings, sidebarCollapsed: collapsed } }
      })
    )
    expect(container.querySelector('nav')?.classList.contains('overflow-hidden')).toBe(false)
    expect((container.querySelector('nav')?.firstElementChild as HTMLElement).style.transform).toBe(
      ''
    )
  }
)

it('swipes from Board through tab order and back to Board', () => {
  const { sidebar, ids } = setup(1)
  act(() => select(null))
  expect(wheel(sidebar, 200).defaultPrevented).toBe(true)
  release()
  expect(useMoly.getState().selectedSessionId).toBe(ids[0])
  wheel(sidebar, -200)
  release()
  expect(useMoly.getState().selectedSessionId).toBeNull()
})

it('swipes past an empty space in both directions and resets to Board when explicitly selected', () => {
  const { sidebar, ids, rerender } = setup()
  const current = useMoly.getState().state
  if (!current) throw new Error('Missing state')
  const state = { ...current, sessions: current.sessions.filter(({ id }) => id !== ids[1]) }
  act(() => useMoly.setState({ state }))
  rerender(
    createElement(
      Profiler,
      { id: 'sidebar', onRender: () => {} },
      createElement(Sidebar, { state })
    )
  )
  wheel(sidebar, 200)
  release()
  expect(useMoly.getState().selectedSpaceId).toBe(ids[1])
  expect(useMoly.getState().selectedSessionId).toBeNull()
  wheel(sidebar, 200)
  release()
  expect(useMoly.getState().selectedSessionId).toBe(ids[2])
  wheel(sidebar, -200)
  release()
  wheel(sidebar, -200)
  release()
  expect(useMoly.getState().selectedSessionId).toBe(ids[0])
  act(() => selectSpace(ids[1]))
  act(() => select(null))
  wheel(sidebar, 200)
  release()
  expect(useMoly.getState().selectedSessionId).toBe(ids[0])
})

it.each([45, 90])(
  'switches on a short fast flick starting at %s and ignores its momentum tail',
  (peak) => {
    const { sidebar, ids } = setup()
    fingers(sidebar, [peak, ...[0.9, 0.8, 0.7, 0.6, 0.5, 0.4].map((f) => peak * f)])
    expect(useMoly.getState().selectedSpaceId).toBe(ids[1])
    fingers(sidebar, [peak * 0.3, peak * 0.2, peak * 0.1])
    release()
    expect(useMoly.getState().selectedSpaceId).toBe(ids[1])
  }
)

it('follows the fingers through single and double dips and the tail after lift-off moves nothing', () => {
  const { sidebar, ids } = setup()
  fingers(sidebar, [20, 30, 25, 30, 20, 15, 30, 30, 30])
  expect(offsetOf(sidebar)).toBeCloseTo(swipeOffset(1, 4, 230, 248))
  expect(useMoly.getState().selectedSpaceId).toBe(ids[0])
  fingers(sidebar, [25, 20, 15, 10, 5])
  expect(offsetOf(sidebar)).toBeCloseTo(swipeOffset(1, 4, 305, 248))
  expect(useMoly.getState().selectedSpaceId).toBe(ids[0])
  wheel(sidebar, 2)
  expect(useMoly.getState().selectedSpaceId).toBe(ids[1])
  const transform = panelOf(sidebar).style.transform
  fingers(sidebar, [1, 1])
  expect(panelOf(sidebar).style.transform).toBe(transform)
  expect(useMoly.getState().selectedSpaceId).toBe(ids[1])
})

it('decides at the sixth steadily decaying event, not after the momentum tail', () => {
  const { sidebar, ids } = setup()
  fingers(sidebar, [40, 60, 80, 70, 60, 50, 40])
  expect(useMoly.getState().selectedSpaceId).toBe(ids[0])
  fingers(sidebar, [30])
  expect(useMoly.getState().selectedSpaceId).toBe(ids[0])
  fingers(sidebar, [20])
  expect(useMoly.getState().selectedSpaceId).toBe(ids[1])
  fingers(sidebar, [10, 5, 2, 1])
  expect(useMoly.getState().selectedSpaceId).toBe(ids[1])
  release()
  expect(useMoly.getState().selectedSpaceId).toBe(ids[1])
  expect(panelOf(sidebar).style.transform).not.toMatch(/translateX\(-/)
})

it('keeps following a slow swipe whose events are far apart and decides at the pause', () => {
  const { sidebar, ids } = setup()
  fingers(sidebar, [20, 19, 18, 17], 100)
  expect(offsetOf(sidebar)).toBeCloseTo(swipeOffset(1, 4, 74, 248))
  expect(useMoly.getState().selectedSpaceId).toBe(ids[0])
  release()
  expect(panelOf(sidebar).style.transform).toBe('none')
  expect(useMoly.getState().selectedSpaceId).toBe(ids[0])
})

it('follows a jittery finger through short shrinking runs and decides at the real lift-off', () => {
  const { sidebar, ids } = setup()
  const trace = [10, 18, 27, 34, 38, 36, 34, 33, 36, 40, 42, 40, 37, 34, 38, 44, 43, 41, 38, 35, 30]
  fingers(sidebar, trace)
  expect(offsetOf(sidebar)).toBeCloseTo(swipeOffset(1, 4, sum(trace), 248))
  expect(useMoly.getState().selectedSpaceId).toBe(ids[0])
  fingers(sidebar, [24])
  expect(useMoly.getState().selectedSpaceId).toBe(ids[1])
})

it('decides after a short pause when no tail follows', () => {
  const { sidebar, ids } = setup()
  fingers(sidebar, [60, 80, 90], 20)
  expect(useMoly.getState().selectedSpaceId).toBe(ids[0])
  act(() => vi.advanceTimersByTime(139))
  expect(useMoly.getState().selectedSpaceId).toBe(ids[0])
  act(() => vi.advanceTimersByTime(1))
  expect(useMoly.getState().selectedSpaceId).toBe(ids[1])
})

it('starts a new swipe once the tail has ended and a growing event arrives', () => {
  const { sidebar, ids } = setup()
  fingers(sidebar, [60, 80, 70, 60, 50, 40, 30, 20])
  expect(useMoly.getState().selectedSpaceId).toBe(ids[1])
  act(() => vi.advanceTimersByTime(500))
  fingers(sidebar, [100, 120, 110, 100, 90, 80, 70, 60])
  expect(useMoly.getState().selectedSpaceId).toBe(ids[2])
})

it('slides the next space in from the side the swipe went toward, clipped until it lands', () => {
  const { sidebar, ids } = setup()
  const panel = panelOf(sidebar)
  const seen: number[] = []
  Object.defineProperty(panel, 'offsetWidth', {
    get: () => {
      seen.push(offsetOf(sidebar))
      return 248
    }
  })
  fingers(sidebar, [100, 100, 80, 60, 40, 30], 16)
  wheel(sidebar, 20)
  expect(useMoly.getState().selectedSpaceId).toBe(ids[0])
  wheel(sidebar, 10)
  expect(useMoly.getState().selectedSpaceId).toBe(ids[1])
  expect(seen).toHaveLength(1)
  expect(seen[0]).toBeCloseTo(swipeEntryOffset(200, 248))
  expect(seen[0]).toBeGreaterThan(0)
  expect(panel.style.transform).toBe('none')
  expect(panel.style.transition).toBe(spaceSwitchTransition('transform'))
  expect(SPACE_SWITCH_MS).toBe(200)
  expect(sidebar.classList.contains('overflow-hidden')).toBe(true)
  act(() => vi.advanceTimersByTime(SPACE_SWITCH_MS - 1))
  expect(sidebar.classList.contains('overflow-hidden')).toBe(true)
  act(() => vi.advanceTimersByTime(1))
  expect(sidebar.classList.contains('overflow-hidden')).toBe(false)
})

it('keeps more than half of the current space in view on every event of a long swipe', () => {
  const { sidebar, ids } = setup()
  const trace = [
    6, 12, 16, 20, 22, 19, 21, 18, 20, 17, 13, 19, 17, 15, 13, 11, 9, 7, 6, 5, 4, 3, 3, 2, 2, 1, 1,
    1
  ].map((delta) => delta * 4)
  for (const delta of trace) {
    wheel(sidebar, delta)
    if (useMoly.getState().selectedSpaceId !== ids[0]) break
    expect(offsetOf(sidebar)).toBeLessThan(0)
    expect(offsetOf(sidebar)).toBeGreaterThan(-124)
    act(() => vi.advanceTimersByTime(16))
  }
  expect(useMoly.getState().selectedSpaceId).toBe(ids[1])
})

it('does not re-render the sidebar per wheel event', () => {
  let renders = 0
  const { sidebar } = setup(0, () => renders++)
  renders = 0
  fingers(sidebar, [2, 2, 2, 2, 2, 2, 2, 2])
  expect(renders).toBe(1)
  act(() => vi.advanceTimersByTime(160))
  expect(renders).toBe(2)
})

it('pins the decision time and space for recorded traces', () => {
  const slow: [number, number][] = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map((i) => [i * 40, 20])
  expect(replay(slow)).toMatchObject({ liftedAt: null, distance: 200, target: 2 })
  const fast: [number, number][] = [
    [0, 30],
    [16, 60],
    [32, 80],
    [48, 90],
    [64, 80],
    [80, 70],
    [96, 60],
    [112, 50],
    [128, 40],
    [144, 30]
  ]
  expect(replay(fast)).toMatchObject({ liftedAt: 144, distance: 260, target: 2 })
  const short: [number, number][] = [
    [0, 50],
    [16, 40],
    [32, 30],
    [48, 20],
    [64, 15],
    [80, 10],
    [96, 5]
  ]
  expect(replay(short)).toMatchObject({ liftedAt: 96, distance: 50, target: 2 })
  const shortSlow: [number, number][] = [
    [0, 10],
    [60, 10],
    [120, 8],
    [180, 6],
    [240, 4]
  ]
  expect(replay(shortSlow)).toMatchObject({ liftedAt: null, distance: 38, target: 1 })
  const slowing: [number, number][] = [
    [0, 20],
    [16, 40],
    [32, 60],
    [48, 60],
    [64, 60],
    [80, 50],
    [96, 40],
    [112, 30],
    [128, 20],
    [144, 10],
    [160, 5]
  ]
  expect(replay(slowing)).toMatchObject({ liftedAt: 160, distance: 240, target: 2 })
  const dips: [number, number][] = [
    [0, 20],
    [16, 40],
    [32, 30],
    [48, 40],
    [64, 30],
    [80, 20],
    [96, 40],
    [112, 40]
  ]
  expect(replay(dips)).toMatchObject({ liftedAt: null, distance: 260, target: 2 })
  const jitteryLiftOff = [
    10, 18, 27, 34, 38, 36, 34, 33, 36, 40, 42, 40, 37, 34, 38, 44, 43, 41, 38, 35, 30, 24, 15, 9, 4
  ]
  expect(
    replay(
      jitteryLiftOff.map((delta, i): [number, number] => [i * 16, delta]),
      1,
      3
    )
  ).toMatchObject({ liftedAt: 21 * 16, distance: 541, target: 2 })
  const reportedSwipe: [number, number][] = [
    6, 12, 16, 20, 22, 19, 21, 18, 20, 17, 13, 19, 17, 15, 13, 11, 9, 7, 6, 5, 4, 3, 3, 2, 2, 1, 1,
    1
  ].map((delta, i) => [i * 16, delta])
  expect(replay(reportedSwipe, 1, 3)).toEqual({ liftedAt: 272, distance: 203, target: 2 })
  expect(replay(fast, 0, 3).target).toBe(1)
  expect(replay(fast, 2, 3).target).toBe(2)
  expect(
    replay(
      fast.map(([at, d]) => [at, -d]),
      0,
      3
    ).target
  ).toBe(0)
})

const distances = Array.from({ length: 1000 }, (_, i) => (i + 1) * 3)

it('pulls the panel less than the fingers with growing resistance and a hard limit', () => {
  let pulled = 0
  let step = Infinity
  for (const distance of distances) {
    const offset = swipeOffset(1, 3, distance, 248)
    expect(offset).toBeLessThan(0)
    expect(-offset).toBeLessThan(distance)
    expect(-offset).toBeLessThan(124)
    expect(swipeOffset(1, 3, -distance, 248)).toBe(-offset)
    expect(-offset - pulled).toBeLessThanOrEqual(step + 1e-9)
    step = -offset - pulled
    pulled = -offset
  }
})

it('never slides a switch in from zero, always from the side the swipe went toward', () => {
  for (const distance of distances) {
    expect(swipeEntryOffset(distance, 248)).toBeGreaterThanOrEqual(62)
    expect(swipeEntryOffset(distance, 248)).toBeLessThan(124)
    expect(swipeEntryOffset(-distance, 248)).toBe(-swipeEntryOffset(distance, 248))
  }
})

it('keeps the flick rules that decide a switch', () => {
  expect(swipeTarget(1, 3, 50, 248, 20)).toBe(2)
  expect(swipeTarget(1, 3, 50, 248, 400)).toBe(1)
  expect(swipeTarget(1, 3, 20, 248, 5)).toBe(1)
})
