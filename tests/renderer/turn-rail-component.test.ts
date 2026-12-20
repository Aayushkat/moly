// @vitest-environment jsdom
import {
  AssistantRuntimeProvider,
  useExternalStoreRuntime,
  type ThreadMessageLike
} from '@assistant-ui/react'
import { act, createElement } from 'react'
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import type { ChatItem } from '../../src/shared/types'
import { threadConverter } from '../../src/renderer/src/chat-thread'
import { Thread } from '../../src/renderer/src/components/aui/Thread'
import { en } from '../../src/renderer/src/strings/en'
import { get, render, stubResizeObserver } from '../fixtures/dom'

stubResizeObserver()

// jsdom has no layout: the viewport is VIEW px tall and each turn TURN px, stacked from the top.
// The chat column is zoomed by `zoom`, which scales viewport positions but not the column's own px.
const VIEW = 400
const TURN = 300
const RAIL_PAD = 12
const PITCH = 6
let turnCount = 4
let zoom = 1
const scrolled = new WeakMap<Element, number>()
const captured = new WeakSet<Element>()
const saved = new Map<string, PropertyDescriptor | undefined>()

function viewportOf(element: Element): Element | null {
  return element.closest('[role="region"]')
}

function stub(name: string, descriptor: PropertyDescriptor): void {
  saved.set(name, Object.getOwnPropertyDescriptor(Element.prototype, name))
  Object.defineProperty(Element.prototype, name, { configurable: true, ...descriptor })
}

beforeAll(() => {
  stub('clientHeight', {
    get(this: Element) {
      return this.getAttribute('role') === 'region' ? VIEW : 0
    }
  })
  stub('scrollHeight', {
    get(this: Element) {
      return this.getAttribute('role') === 'region' ? turnCount * TURN : 0
    }
  })
  stub('scrollTop', {
    get(this: Element) {
      return scrolled.get(this) ?? 0
    },
    set(this: Element, value: number) {
      scrolled.set(this, Math.max(0, Math.min(value, turnCount * TURN - VIEW)))
    }
  })
  stub('getBoundingClientRect', {
    value(this: Element) {
      const id = this.getAttribute('data-message-id')
      const viewport = viewportOf(this)
      const index = id ? Number(id.slice(1, id.indexOf(':'))) - 1 : -1
      const top = index >= 0 && viewport ? (index * TURN - viewport.scrollTop) * zoom : 0
      return { top, bottom: top + TURN * zoom, left: 0, right: 24, width: 24, height: TURN * zoom }
    }
  })
  stub('currentCSSZoom', {
    get() {
      return zoom
    }
  })
  stub('setPointerCapture', {
    value(this: Element) {
      captured.add(this)
    }
  })
  stub('hasPointerCapture', {
    value(this: Element) {
      return captured.has(this)
    }
  })
  stub('releasePointerCapture', {
    value(this: Element) {
      captured.delete(this)
    }
  })
})

afterAll(() => {
  for (const [name, descriptor] of saved) {
    if (descriptor) Object.defineProperty(Element.prototype, name, descriptor)
    else Reflect.deleteProperty(Element.prototype, name)
  }
})

beforeEach(() => {
  turnCount = 4
  zoom = 1
  vi.useFakeTimers()
})
afterEach(() => vi.useRealTimers())

function text(value: string): { type: 'text'; text: string } {
  return { type: 'text', text: value }
}

function turn(
  index: number,
  question: string,
  extra: Partial<Extract<ChatItem, { kind: 'user' }>> = {}
): ChatItem[] {
  const turnId = `t${index}`
  return [
    {
      kind: 'user',
      id: `${turnId}-u`,
      turnId,
      content: [text(question)],
      createdAt: `2026-11-17T08:0${index}:00Z`,
      ...extra
    },
    { kind: 'agent', id: `${turnId}-a`, turnId, content: [text(`Answer ${index}`)] },
    { kind: 'turn-end', id: `${turnId}-e`, turnId, stopReason: 'end_turn' }
  ]
}

const envelope = en.comms.envelope
  .replace('{label}', 'Orchestrator')
  .replace('{id}', 'abc')
  .replace('{taskTitle}', 'Moly Lab')
  .replace('{text}', 'Candidate bug')

const items = [
  ...turn(1, 'Where is the work now?'),
  ...turn(2, 'File it'),
  ...turn(3, envelope, { origin: 'message' }),
  ...turn(4, 'Ship it')
]

function Chat(): React.JSX.Element {
  const runtime = useExternalStoreRuntime({
    messages: threadConverter()(items.slice(0, turnCount * 3)),
    convertMessage: (message) => message,
    isRunning: false,
    onNew: async () => undefined
  })
  return createElement(
    AssistantRuntimeProvider,
    { runtime },
    createElement(Thread, {
      agent: 'claude',
      streaming: false,
      handoverFile: null,
      chatTextSize: 100,
      onToggleFold: () => undefined
    })
  )
}

function pointer(target: Element, type: string, tick: number): void {
  act(() => {
    target.dispatchEvent(
      new MouseEvent(type, {
        bubbles: true,
        clientX: 12,
        clientY: (RAIL_PAD + tick * PITCH + 1) * zoom
      })
    )
  })
}

// The chat column's top padding, which jsdom only computes from inline style.
const COLUMN_PAD = 24

function renderChat(component: () => React.JSX.Element = Chat): HTMLElement {
  const { container } = render(createElement(component))
  const column = get(container, 'div[role="region"]').firstElementChild
  if (column instanceof HTMLElement) column.style.paddingTop = `${COLUMN_PAD}px`
  return container
}

function onScreen(container: HTMLElement): string[] {
  return [...container.querySelectorAll('[data-on-screen]')].map(
    (tick) => tick.getAttribute('data-turn-tick') ?? ''
  )
}

it('stays hidden while the whole chat fits on screen', () => {
  turnCount = 1
  const container = renderChat()
  expect(container.querySelector('[data-chat-rail]')).toBeNull()
})

it('puts the rail column before the transcript and opens the hover card to its right', () => {
  const container = renderChat()
  const transcript = get(container, 'div[role="region"]')
  const rail = transcript.previousElementSibling
  expect(rail).not.toBeNull()
  expect(rail?.parentElement?.firstElementChild).toBe(rail)
  expect(rail?.contains(get(container, 'span[data-turn-tick]'))).toBe(true)
  pointer(get(container, 'div[data-chat-rail]'), 'pointermove', 1)
  const card = get(container, 'div[data-turn-card]')
  expect(card.parentElement).toBe(rail)
  expect(card.classList).toContain('left-full')
})

it('caps the hover card inside the window in the zoomed column pixels', () => {
  zoom = 1.3
  const container = renderChat()
  pointer(get(container, 'div[data-chat-rail]'), 'pointermove', 1)
  const room = window.innerWidth / zoom - 8
  expect(parseFloat(get(container, 'div[data-turn-card]').style.maxWidth)).toBeCloseTo(room, 3)
})

it('shows one tick per turn and brightens the turns on screen as the chat scrolls', () => {
  const container = renderChat()
  expect(container.querySelectorAll('[data-turn-tick]')).toHaveLength(4)
  expect(onScreen(container)).toEqual(['t3:user', 't4:user'])
  const viewport = get(container, 'div[role="region"]')
  act(() => {
    viewport.scrollTop = 500
    viewport.dispatchEvent(new Event('scroll'))
    vi.advanceTimersByTime(16)
  })
  expect(onScreen(container)).toEqual(['t2:user', 't3:user'])
})

it('shows the message, its answer, the time and the sender of a session message on hover', () => {
  const container = renderChat()
  const rail = get(container, 'div[data-chat-rail]')
  pointer(rail, 'pointermove', 2)
  const card = get(container, 'div[data-turn-card]')
  expect(card.textContent).toContain('From Orchestrator')
  expect(card.textContent).toContain('Candidate bug')
  expect(card.textContent).toContain('Answer 3')
  expect(card.textContent).toContain('3 of 4')
  expect(get(card, 'time').getAttribute('dateTime')).toBe('2026-11-17T08:03:00Z')
  act(() => {
    rail.dispatchEvent(
      new MouseEvent('pointerout', { bubbles: true, relatedTarget: document.body })
    )
  })
  expect(container.querySelector('[data-turn-card]')).toBeNull()
})

it('scrolls the clicked turn to the top of the chat', () => {
  const container = renderChat()
  const rail = get(container, 'div[data-chat-rail]')
  pointer(rail, 'pointerdown', 1)
  pointer(rail, 'pointerup', 1)
  expect(get(container, 'div[role="region"]').scrollTop).toBe(TURN - COLUMN_PAD)
})

it('scrolls the chat along a drag and lets go on release', () => {
  const container = renderChat()
  const rail = get(container, 'div[data-chat-rail]')
  const viewport = get(container, 'div[role="region"]')
  pointer(rail, 'pointerdown', 0)
  expect(viewport.scrollTop).toBe(0)
  pointer(rail, 'pointermove', 2)
  expect(viewport.scrollTop).toBe(2 * TURN - COLUMN_PAD)
  expect(get(container, 'div[data-turn-card]').textContent).toContain('3 of 4')
  pointer(rail, 'pointerup', 2)
  pointer(rail, 'pointermove', 1)
  expect(viewport.scrollTop).toBe(2 * TURN - COLUMN_PAD)
})

it('ignores a right click on the rail', () => {
  const container = renderChat()
  const rail = get(container, 'div[data-chat-rail]')
  const viewport = get(container, 'div[role="region"]')
  const before = viewport.scrollTop
  act(() => {
    rail.dispatchEvent(
      new MouseEvent('pointerdown', { bubbles: true, button: 2, clientY: RAIL_PAD + PITCH + 1 })
    )
  })
  expect(viewport.scrollTop).toBe(before)
})

it('hovers, jumps to, drags along and marks the turns under a zoomed chat column', () => {
  zoom = 1.3
  const container = renderChat()
  const rail = get(container, 'div[data-chat-rail]')
  const viewport = get(container, 'div[role="region"]')
  // Turn 3 starts 350 column px down: inside the 400 px view, but 455 viewport px.
  act(() => {
    viewport.scrollTop = 250
    viewport.dispatchEvent(new Event('scroll'))
    vi.advanceTimersByTime(16)
  })
  expect(onScreen(container)).toEqual(['t1:user', 't2:user', 't3:user'])
  pointer(rail, 'pointermove', 1)
  expect(get(container, 'div[data-turn-card]').textContent).toContain('2 of 4')
  pointer(rail, 'pointerdown', 1)
  expect(viewport.scrollTop).toBe(TURN - COLUMN_PAD)
  pointer(rail, 'pointermove', 2)
  expect(viewport.scrollTop).toBe(2 * TURN - COLUMN_PAD)
  pointer(rail, 'pointerup', 2)
})

// A folded block, then two turns: the bar sits first on the rail, the ticks follow at 6 px.
const folded: ThreadMessageLike[] = [
  {
    id: 't0:fold',
    role: 'system',
    content: [text('')],
    metadata: {
      custom: {
        fold: {
          id: 't0:fold',
          label: 'Nov 16 · 3 messages',
          size: 3,
          first: 'Plan the week',
          last: 'Ship the fix',
          from: '2026-11-16T08:00:00Z',
          to: '2026-11-16T18:00:00Z',
          events: 0,
          messages: 3,
          merged: 22,
          stuck: 4
        },
        foldOpen: false
      }
    }
  },
  { id: 't1:u', role: 'user', content: [text('Question one')] },
  { id: 't2:u', role: 'user', content: [text('Question two')] }
]

it('shows a folded block as a bar with its summary on hover and opens it on a click', () => {
  const toggled: string[] = []
  function Folded(): React.JSX.Element {
    const runtime = useExternalStoreRuntime({
      messages: folded,
      convertMessage: (message) => message,
      isRunning: false,
      onNew: async () => undefined
    })
    return createElement(
      AssistantRuntimeProvider,
      { runtime },
      createElement(Thread, {
        agent: 'claude',
        streaming: false,
        handoverFile: null,
        chatTextSize: 100,
        onToggleFold: (id: string) => toggled.push(id)
      })
    )
  }
  const { container } = render(createElement(Folded))
  expect(container.querySelectorAll('[data-rail-bar]')).toHaveLength(1)
  expect(container.querySelectorAll('[data-turn-tick]')).toHaveLength(2)
  const rail = get(container, 'div[data-chat-rail]')
  const barY = RAIL_PAD + 3
  const at = (type: string, clientY: number): void =>
    act(() => {
      rail.dispatchEvent(new MouseEvent(type, { bubbles: true, clientX: 12, clientY }))
    })
  at('pointermove', barY)
  const card = get(container, 'div[data-turn-card]')
  expect(card.textContent).toContain('22 tasks merged, 4 got stuck in checks')
  expect(card.textContent).toContain('Plan the week')
  expect(card.textContent).toContain('Ship the fix')
  at('pointermove', RAIL_PAD + 2 * 6 + 5)
  expect(get(container, 'div[data-turn-card]').textContent).toContain('2 of 2')
  at('pointerdown', barY)
  expect(toggled).toEqual(['t0:fold'])
})

const dayMarker = (id: string, day: string, merged: number): ThreadMessageLike => ({
  id,
  role: 'system',
  content: [text('')],
  metadata: {
    custom: {
      fold: {
        id,
        day,
        label: day,
        size: 2,
        first: '',
        last: '',
        events: 10,
        messages: 2,
        merged,
        stuck: 0
      },
      foldOpen: false
    }
  }
})

it('folds past months into one bar that jumps to its first day and opens nothing', () => {
  vi.setSystemTime(new Date(2026, 11, 10, 12))
  turnCount = 5
  const toggled: string[] = []
  const months: ThreadMessageLike[] = [
    { id: 't1:u', role: 'user', content: [text('Question one')] },
    dayMarker('t2:fold', '2026-11-18', 4),
    dayMarker('t3:fold', '2026-11-19', 9),
    dayMarker('t4:fold', '2026-12-01', 1),
    dayMarker('t5:fold', '2026-12-02', 2)
  ]
  function Months(): React.JSX.Element {
    const runtime = useExternalStoreRuntime({
      messages: months,
      convertMessage: (message) => message,
      isRunning: false,
      onNew: async () => undefined
    })
    return createElement(
      AssistantRuntimeProvider,
      { runtime },
      createElement(Thread, {
        agent: 'claude',
        streaming: false,
        handoverFile: null,
        chatTextSize: 100,
        onToggleFold: (id: string) => toggled.push(id)
      })
    )
  }
  const container = renderChat(Months)
  expect(
    [...container.querySelectorAll('[data-rail-month]')].map((month) =>
      month.getAttribute('data-rail-month')
    )
  ).toEqual(['t2:fold'])
  expect(
    [...container.querySelectorAll('[data-rail-bar]')].map((bar) =>
      bar.getAttribute('data-rail-bar')
    )
  ).toEqual(['t4:fold', 't5:fold'])
  expect(get(container, 'span[data-rail-label]').textContent).toBe('Dec')
  const rail = get(container, 'div[data-chat-rail]')
  const monthY = RAIL_PAD + PITCH + 6
  const at = (type: string): void =>
    act(() => {
      rail.dispatchEvent(new MouseEvent(type, { bubbles: true, clientX: 12, clientY: monthY }))
    })
  at('pointermove')
  const card = get(container, 'div[data-turn-card]').textContent
  expect(card).toContain('November · 2 days · 20 events · 4 messages')
  expect(card).toContain('13 tasks merged')
  expect(card).toContain('Busiest day Nov 19: 9 merged')
  expect(card).toContain('Nov 18 – Nov 19')
  at('pointerdown')
  at('pointerup')
  expect(get(container, 'div[role="region"]').scrollTop).toBe(TURN - COLUMN_PAD)
  expect(toggled).toEqual([])
})
