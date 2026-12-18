import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import {
  SWITCHER_DELAY_MS,
  createSessionSwitcher,
  startIndex,
  type SwitcherController,
  type SwitcherView
} from '../../src/renderer/src/session-switcher'
import { modifiersHeld, sessionSwitchStep } from '../../src/shared/shortcuts'

const ids = ['a', 'b', 'c']
let views: (SwitcherView | null)[]

beforeEach(() => {
  vi.useFakeTimers()
  views = []
})
afterEach(() => vi.useRealTimers())

const make = (): SwitcherController => createSessionSwitcher((view) => views.push(view))
const last = (): SwitcherView | null | undefined => views.at(-1)

it('first step lands on the next row, or the last going back, or the first from the Board', () => {
  expect(startIndex(ids, 'a', 1)).toBe(1)
  expect(startIndex(ids, 'a', -1)).toBe(2)
  expect(startIndex(ids, null, 1)).toBe(0)
  expect(startIndex(ids, null, -1)).toBe(2)
})

it('a tap releases before the list shows and opens the second row', () => {
  const switcher = make()
  switcher.step(ids, 'a', 1)
  vi.advanceTimersByTime(SWITCHER_DELAY_MS - 1)
  expect(last()).toMatchObject({ index: 1, shown: false })
  expect(switcher.release()).toBe('b')
  vi.advanceTimersByTime(SWITCHER_DELAY_MS)
  expect(last()).toBeNull()
  expect(views.some((view) => view?.shown)).toBe(false)
})

it('holding shows the list, steps wrap, and the pointed row opens on release', () => {
  const switcher = make()
  switcher.step(ids, 'a', 1)
  vi.advanceTimersByTime(SWITCHER_DELAY_MS)
  expect(last()).toMatchObject({ shown: true })
  switcher.step(ids, 'a', 1)
  switcher.step(ids, 'a', 1)
  expect(last()).toMatchObject({ index: 0, shown: true })
  switcher.move(-1)
  expect(last()).toMatchObject({ index: 2 })
  switcher.point(1)
  expect(switcher.release()).toBe('b')
})

it('cancel closes without opening and stops the timer', () => {
  const switcher = make()
  switcher.step(ids, 'a', 1)
  switcher.cancel()
  vi.advanceTimersByTime(SWITCHER_DELAY_MS)
  expect(last()).toBeNull()
  expect(switcher.release()).toBeNull()
  expect(switcher.active()).toBe(false)
})

it('does nothing with fewer than two sessions', () => {
  const switcher = make()
  switcher.step(['a'], 'a', 1)
  expect(views).toEqual([])
})

it('derives direction and the held modifier from the configured binding', () => {
  expect(sessionSwitchStep('Alt+j', 'Alt+j')).toBe(1)
  expect(sessionSwitchStep('Alt+j', 'Alt+Shift+j')).toBe(-1)
  expect(sessionSwitchStep('Alt+j', 'Control+tab')).toBeNull()
  const none = { metaKey: false, ctrlKey: false, altKey: false }
  expect(modifiersHeld('Alt+j', { ...none, altKey: true })).toBe(true)
  expect(modifiersHeld('Alt+j', { ...none, ctrlKey: true })).toBe(false)
  expect(modifiersHeld('Control+tab', { ...none, ctrlKey: true })).toBe(true)
  expect(modifiersHeld('Control+tab', none)).toBe(false)
})
