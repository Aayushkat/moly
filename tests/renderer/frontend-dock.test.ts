// @vitest-environment jsdom
import { act, createElement } from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import type { EditState, Inspector } from '../../src/shared/direct-edit'
import type { FreezeReport, PinsState, PinView } from '../../src/shared/frontend-mode'
import type { ThemeToken, TokenCategory } from '../../src/shared/theme'
import type { PendingPrompt } from '../../src/shared/types'
import { FrontendDock } from '../../src/renderer/src/components/frontend/FrontendDock'
import { frontendStatus } from '../../src/renderer/src/frontend-status'
import { apply, useMoly } from '../../src/renderer/src/store'
import { defaultState } from '../../src/main/store'
import { button, change, click, get, mockMoly, render } from '../fixtures/dom'
import { sessionOf } from '../fixtures/session'

const base: PinsState = {
  sessionId: 'task',
  open: true,
  picker: null,
  frozen: null,
  pins: [],
  activePinId: null,
  notice: null
}

function dock(pins: PinsState): HTMLElement {
  mockMoly({})
  return render(createElement(FrontendDock, { pins, act: vi.fn() })).container
}

it('lists what the freeze could not hold', () => {
  const report: FreezeReport = {
    animations: 1,
    videos: 0,
    hoverRules: 0,
    skipped: [
      { kind: 'cross-origin-stylesheet', count: 1 },
      { kind: 'iframe', count: 2 },
      { kind: 'hover-rule', count: 3 },
      { kind: 'timer-driven-animation' }
    ]
  }
  expect(dock({ ...base, frozen: report }).textContent).toContain(
    'Could not hold: 1 cross-origin stylesheet, 2 iframes, 3 hover rules, timer-driven animation'
  )
  expect(dock({ ...base, frozen: { ...report, skipped: [] } }).textContent).not.toContain(
    'Could not hold'
  )
})

it('shows the frontend session as running, queued behind the running session, failed or idle', () => {
  const frontend = sessionOf('front', { taskId: 'task', frontend: true, status: 'running' })
  const main = sessionOf('main', {
    taskId: 'task',
    agent: 'codex',
    status: 'running',
    name: 'Export fix'
  })
  const state = { ...defaultState(), sessions: [frontend, main] }
  const prompt: PendingPrompt = {
    images: [],
    id: 'p1',
    sessionId: 'front',
    text: 'next',
    status: 'queued',
    createdAt: frontend.createdAt,
    origin: 'user',
    fromSessionId: null,
    startsTurn: true
  }
  expect(frontendStatus(state, frontend)).toEqual({ glyph: 'running', parts: ['Running'] })
  expect(frontendStatus({ ...state, pendingPrompts: [prompt] }, frontend).parts).toEqual([
    'Running',
    '1 queued'
  ])
  expect(frontendStatus(state, { ...frontend, status: 'queued' })).toEqual({
    glyph: 'queued',
    parts: ['Queued', 'Waiting for Export fix to finish its turn']
  })
  expect(frontendStatus(state, { ...frontend, status: 'error' })).toEqual({
    glyph: 'error',
    parts: ['Error']
  })
  expect(frontendStatus(state, { ...frontend, status: 'stopped' }).glyph).toBe('idle')
})

it('shows no send bar while there is nothing to send and no frontend session', () => {
  expect(dock(base).textContent).not.toContain('Send')
})

afterEach(() => act(() => useMoly.setState({ frontendEdits: {}, sendingPins: {} })))

it('shows the restored text in the inspector after edit, Apply and Undo, and keeps unsent typing', async () => {
  const pin: PinView = {
    id: 'pin',
    n: 1,
    onPage: true,
    crop: false,
    drawings: 0,
    target: {
      kind: 'element',
      elements: [
        {
          element: {
            tag: 'p',
            id: null,
            classes: [],
            text: 'Pick a plan',
            box: { x: 0, y: 0, width: 10, height: 10 },
            styles: {
              color: 'rgb(0, 0, 0)',
              backgroundColor: 'rgb(255, 255, 255)',
              fontSize: '14px',
              fontFamily: 'system-ui',
              display: 'block',
              position: 'static'
            },
            selector: 'p',
            components: ['App']
          },
          located: { source: null, note: null, shared: null, producerCount: 1 }
        }
      ]
    }
  }
  const tokens: Record<TokenCategory, ThemeToken[]> = {
    color: [],
    spacing: [],
    fontSize: [],
    fontWeight: [],
    radius: [],
    shadow: [],
    borderWidth: []
  }
  let pageText = 'Pick a plan'
  const inspector = (): Inspector => ({
    pinId: 'pin',
    tokens,
    current: {},
    text: pageText,
    unavailable: [],
    producerCount: 1
  })
  const edit = (patch: Partial<EditState>): void =>
    act(() =>
      apply({
        type: 'frontend-edit',
        sessionId: 'task',
        edit: {
          id: 'e1',
          pinId: 'pin',
          edit: null,
          plan: null,
          applied: null,
          notice: null,
          ...patch
        }
      })
    )
  mockMoly({
    inspectPin: vi.fn(async () => inspector()),
    previewEdit: vi.fn(async () => {
      edit({
        edit: { property: 'text', text: 'Pick one' },
        plan: {
          ok: true,
          summary: 'App.tsx:3',
          producerCount: 1
        }
      })
    }),
    applyEdit: vi.fn(async () => {
      pageText = 'Pick one'
      edit({ applied: { file: 'src/App.tsx' } })
    }),
    undoEdit: vi.fn(async () => {
      pageText = 'Pick a plan'
      edit({})
    })
  })
  const { container } = render(
    createElement(FrontendDock, {
      pins: { ...base, pins: [pin] },
      act: (action: Promise<unknown>) => void action
    })
  )
  await click(button(container, 'Edit pin 1'))
  const field = (): HTMLInputElement => get(container, 'input[id="inspector-text"]')
  expect(field().value).toBe('Pick a plan')
  await change(field(), 'Pick one')
  await act(async () =>
    field().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
  )
  await click(button(container, 'Apply'))
  expect(field().value).toBe('Pick one')
  await click(button(container, 'Undo'))
  expect(field().value).toBe('Pick a plan')
  await change(field(), 'Draft')
  edit({ notice: 'Written elsewhere' })
  expect(field().value).toBe('Draft')
})

it('locks a pin note while its batch is being sent', () => {
  const pin: PinView = {
    id: 'pin',
    n: 1,
    target: { kind: 'page', route: '/', title: 'Home', component: null, page: null, tree: [] },
    onPage: true,
    crop: false,
    drawings: 0
  }
  const note = (): HTMLTextAreaElement => get(container, 'textarea')
  const { container } = render(
    createElement(FrontendDock, { pins: { ...base, pins: [pin] }, act: vi.fn() })
  )
  expect(note().readOnly).toBe(false)
  act(() => useMoly.setState({ sendingPins: { task: true } }))
  expect(note().readOnly).toBe(true)
  act(() => useMoly.setState({ sendingPins: {} }))
  expect(note().readOnly).toBe(false)
})
