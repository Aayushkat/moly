// @vitest-environment jsdom
import { t } from '../../src/renderer/src/strings/t'
import { act, createElement, useState } from 'react'
import { beforeEach, expect, it, vi, type Mock } from 'vitest'
import { coversTooMuch, QuickReplies } from '../../src/renderer/src/components/QuickReplies'
import { button, click, render, stubResizeObserver } from '../fixtures/dom'
import type { QuickReplyState } from '../../src/shared/types'

beforeEach(stubResizeObserver)

const value: QuickReplyState = {
  kind: 'generated',
  id: 'q',
  question: 'File it?',
  loading: false,
  replies: [
    { text: 'Yes', recommended: true },
    { text: 'No', recommended: false },
    { text: 'Later', recommended: false }
  ]
}

const native = (
  extra: Partial<Extract<QuickReplyState, { kind: 'native' }>> = {}
): QuickReplyState => ({
  ...value,
  kind: 'native',
  loading: false,
  multiple: false,
  secret: false,
  ...extra
})

function props(): {
  onReply: Mock<(choice: number[]) => void>
  onOther: Mock<() => void>
  onCollapsedChange: Mock<(collapsed: boolean) => void>
  agent: string
  collapsed: boolean | undefined
  chatRef: { current: HTMLDivElement | null }
} {
  return {
    onReply: vi.fn(),
    onOther: vi.fn(),
    onCollapsedChange: vi.fn(),
    agent: 'Claude',
    collapsed: undefined,
    chatRef: { current: null }
  }
}

function press(key: string, target: EventTarget = document.body): KeyboardEvent {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })
  act(() => {
    target.dispatchEvent(event)
  })
  return event
}

function rows(container: HTMLElement): HTMLButtonElement[] {
  return [...container.querySelectorAll<HTMLButtonElement>('.qc-row')]
}

it('shows the full question with the short label as a tag before it', () => {
  const view = render(
    createElement(QuickReplies, {
      ...props(),
      value: native({ label: 'ENG-47', question: 'Create ENG-47?' })
    })
  )
  const head = view.container.querySelector('.qc-head')
  expect(head?.textContent).toBe('ENG-47Create ENG-47?')
  expect(head?.querySelector('.qc-tag')?.textContent).toBe('ENG-47')
})

it('numbers each option and shows its explanation under the label, or the label alone', () => {
  const replies = [
    { text: 'Yes', recommended: false, description: 'Adds it to the plan' },
    { text: 'No', recommended: false }
  ]
  const view = render(createElement(QuickReplies, { ...props(), value: native({ replies }) }))
  const [first, second] = rows(view.container)
  expect(first.querySelector('kbd')?.textContent).toBe('1')
  expect(first.querySelector('.qc-text')?.textContent).toBe('Yes')
  expect(first.querySelector('.qc-desc')?.textContent).toBe('Adds it to the plan')
  expect(second.querySelector('kbd')?.textContent).toBe('2')
  expect(second.querySelector('.qc-desc')).toBeNull()
})

it('marks the recommended option with a tag and an accent label, first in the list', async () => {
  const p = props()
  const view = render(createElement(QuickReplies, { ...p, value }))
  const [first] = rows(view.container)
  expect(first.dataset.recommended).toBe('true')
  expect(first.querySelector('.qc-rec')?.textContent).toBe('Recommended')
  expect(first.querySelector('.qc-text')?.textContent).toBe('Yes')
  expect(rows(view.container)[1].querySelector('.qc-rec')).toBeNull()
  await click(first)
  expect(p.onReply).toHaveBeenCalledExactlyOnceWith([0])
})

it('picks with keys 1-4, moves with arrows, picks the highlight with Enter and collapses with Esc', () => {
  const p = props()
  const view = render(createElement(QuickReplies, { ...p, value }))
  press('2')
  expect(p.onReply).toHaveBeenLastCalledWith([1])
  press('4')
  expect(p.onReply).toHaveBeenCalledTimes(1)
  press('ArrowDown')
  expect(rows(view.container)[1].dataset.active).toBe('true')
  press('Enter')
  expect(p.onReply).toHaveBeenLastCalledWith([1])
  press('ArrowUp')
  press('ArrowUp')
  expect(rows(view.container)[2].dataset.active).toBe('true')
  press('Escape')
  expect(p.onCollapsedChange).toHaveBeenCalledOnce()
})

it('leaves digits to a focused composer, ignores other keys while it holds text and removes its listener on unmount', () => {
  const p = props()
  const view = render(createElement(QuickReplies, { ...p, value }))
  const composer = document.createElement('textarea')
  const composerRoot = document.createElement('div')
  composerRoot.className = 'composer'
  document.body.append(composerRoot, composer)
  const outsideEscape = new KeyboardEvent('keydown', {
    key: 'Escape',
    bubbles: true,
    cancelable: true
  })
  act(() => composer.dispatchEvent(outsideEscape))
  expect(outsideEscape.defaultPrevented).toBe(false)
  expect(p.onCollapsedChange).not.toHaveBeenCalled()
  composerRoot.append(composer)
  composer.value = 'typing'
  press('1', composer)
  press('Escape', composer)
  expect(p.onReply).not.toHaveBeenCalled()
  expect(p.onCollapsedChange).toHaveBeenCalledExactlyOnceWith(true)
  composer.value = ''
  expect(press('1', composer).defaultPrevented).toBe(false)
  expect(p.onReply).not.toHaveBeenCalled()
  press('ArrowDown', composer)
  expect(rows(view.container)[1].dataset.active).toBe('true')
  press('1')
  expect(p.onReply).toHaveBeenCalledOnce()
  view.unmount()
  press('2')
  expect(p.onReply).toHaveBeenCalledOnce()
  composerRoot.remove()
})

it('ends with a link that hands focus to the composer', async () => {
  const p = props()
  const view = render(createElement(QuickReplies, { ...p, value }))
  await click(button(view.container, 'Something else? Type it below'))
  expect(p.onOther).toHaveBeenCalledOnce()
  expect(p.onReply).not.toHaveBeenCalled()
})

it('collects several answers with checkboxes and a Send N button that is disabled with none', async () => {
  const p = props()
  const view = render(createElement(QuickReplies, { ...p, value: native({ multiple: true }) }))
  expect(view.container.querySelector('.qc-box')).not.toBeNull()
  expect(button(view.container, 'Send').disabled).toBe(true)
  await click(rows(view.container)[0])
  await click(rows(view.container)[1])
  expect(p.onReply).not.toHaveBeenCalled()
  const send = button(view.container, 'Send 2')
  expect(send.disabled).toBe(false)
  press('1')
  expect(button(view.container, 'Send 1').disabled).toBe(false)
  press('1')
  await click(button(view.container, 'Send 2'))
  expect(p.onReply).toHaveBeenCalledExactlyOnceWith([1, 0])
})

it('uses the same card without explanations for generated replies', () => {
  const view = render(createElement(QuickReplies, { ...props(), value }))
  expect(view.container.querySelector('.qc-head')?.textContent).toBe('File it?')
  expect(rows(view.container).map((row) => row.querySelector('kbd')?.textContent)).toEqual([
    '1',
    '2',
    '3'
  ])
  expect(view.container.querySelector('.qc-desc')).toBeNull()
  expect(view.container.querySelector('.qc-foot')).not.toBeNull()
})

it('highlights no row until an arrow is pressed and Enter then picks the first', () => {
  const p = props()
  const view = render(createElement(QuickReplies, { ...p, value }))
  expect(view.container.querySelector('[data-active]')).toBeNull()
  press('Enter')
  expect(p.onReply).toHaveBeenCalledExactlyOnceWith([0])
})

it('leaves Enter and Shift+Enter to a composer that already handled them', () => {
  const p = props()
  render(createElement(QuickReplies, { ...p, value }))
  const composer = document.createElement('textarea')
  composer.addEventListener('keydown', (event) => event.preventDefault())
  document.body.append(composer)
  press('Enter', composer)
  act(() => {
    document.body.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'Enter',
        shiftKey: true,
        bubbles: true,
        cancelable: true
      })
    )
  })
  expect(p.onReply).not.toHaveBeenCalled()
  composer.remove()
})

it('does not pick twice when Enter lands on a focused row', async () => {
  const p = props()
  const view = render(createElement(QuickReplies, { ...p, value }))
  press('Enter', rows(view.container)[1])
  expect(p.onReply).not.toHaveBeenCalled()
})

it('shows only a thin status placeholder while preparing and removes it when dismissed', () => {
  const p = props()
  const view = render(
    createElement(QuickReplies, { ...p, value: { ...value, kind: 'generated', loading: true } })
  )
  expect(view.container.querySelector('[role="status"]')?.className).toContain('min-h-8')
  expect(view.container.querySelector('button')).toBeNull()
  press('1')
  press('Escape')
  expect(p.onReply).not.toHaveBeenCalled()
  expect(p.onCollapsedChange).not.toHaveBeenCalled()
  view.rerender(createElement(QuickReplies, { ...p, value: undefined }))
  expect(view.container.textContent).toBe('')
})

it('shows the secret question and composer notice without buttons or keys', () => {
  const p = props()
  const secret = native({ secret: true })
  const view = render(createElement(QuickReplies, { ...p, value: secret }))
  expect(view.container.textContent).toContain(secret.question)
  expect(view.container.textContent).toContain(
    'Your next message answers this question and is not kept in the history.'
  )
  expect(view.container.querySelector('button')).toBeNull()
  press('1')
  expect(p.onReply).not.toHaveBeenCalled()
})

it('rows with the same wording but different markers stay separate multi-select choices', async () => {
  const p = props()
  const replies = [
    { text: 'Run (Recommended)', recommended: true },
    { text: 'Run', recommended: false }
  ]
  const view = render(
    createElement(QuickReplies, { ...p, value: native({ multiple: true, replies }) })
  )
  await click(rows(view.container)[0])
  const [first, second] = rows(view.container)
  expect(first.getAttribute('aria-pressed')).toBe('true')
  expect(second.getAttribute('aria-pressed')).toBe('false')
  await click(button(view.container, 'Send 1'))
  expect(p.onReply).toHaveBeenCalledExactlyOnceWith([0])
})

it('rows with identical text are separate choices answered by position', async () => {
  const p = props()
  const replies = [
    { text: 'Go', recommended: false },
    { text: 'Go', recommended: false },
    { text: 'Go', recommended: false }
  ]
  const view = render(
    createElement(QuickReplies, { ...p, value: native({ multiple: true, replies }) })
  )
  await click(rows(view.container)[2])
  await click(rows(view.container)[0])
  expect(rows(view.container).map((row) => row.getAttribute('aria-pressed'))).toEqual([
    'true',
    'false',
    'true'
  ])
  await click(button(view.container, 'Send 2'))
  expect(p.onReply).toHaveBeenCalledExactlyOnceWith([2, 0])
})

it('collapses from the corner and expands from a one-line question summary', async () => {
  const p = props()
  const view = render(createElement(QuickReplies, { ...p, value }))
  expect(view.container.textContent).toContain('Esc to collapse')
  await click(button(view.container, 'Collapse question'))
  expect(p.onCollapsedChange).toHaveBeenCalledExactlyOnceWith(true)
  view.rerender(createElement(QuickReplies, { ...p, value, collapsed: true }))
  expect(rows(view.container)).toHaveLength(0)
  const summary = button(view.container, 'Claude asks · 3 options·File it?')
  expect(summary.getAttribute('aria-expanded')).toBe('false')
  expect(document.activeElement).toBe(summary)
  expect(summary.querySelector('.truncate')?.textContent).toBe('File it?')
  await click(summary)
  expect(p.onCollapsedChange).toHaveBeenLastCalledWith(false)
  view.rerender(createElement(QuickReplies, { ...p, value, collapsed: false }))
  expect(rows(view.container)).toHaveLength(3)
  expect(document.activeElement).toBe(button(view.container, 'Collapse question'))
})

it('leaves number keys and Enter to the composer while collapsed', () => {
  const p = props()
  const view = render(createElement(QuickReplies, { ...p, value, collapsed: true }))
  const composer = document.createElement('textarea')
  view.container.append(composer)
  for (const key of ['1', '2', '3', '4', 'Enter', 'Escape']) {
    const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })
    act(() => composer.dispatchEvent(event))
    expect(event.defaultPrevented).toBe(false)
  }
  expect(p.onReply).not.toHaveBeenCalled()
  expect(p.onCollapsedChange).not.toHaveBeenCalled()
})

it('collapses only above 40 percent of a nonzero chat height', () => {
  expect(coversTooMuch(200, 500)).toBe(false)
  expect(coversTooMuch(201, 500)).toBe(true)
  expect(coversTooMuch(200, 0)).toBe(false)
})

it('auto-collapses above 40 percent, checks resize, permits explicit expansion and cleans up', () => {
  const chat = document.createElement('div')
  let height = 500
  Object.defineProperty(chat, 'clientHeight', { get: () => height })
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(200)
  let resized = (): void => {}
  const disconnect = vi.fn(() => {
    resized = () => {}
  })
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(callback: () => void) {
        resized = callback
      }
      observe = vi.fn()
      disconnect = disconnect
    }
  )
  const p = { ...props(), chatRef: { current: chat } }
  const view = render(createElement(QuickReplies, { ...p, value }))
  expect(p.onCollapsedChange).not.toHaveBeenCalled()
  height = 499
  act(() => resized())
  expect(p.onCollapsedChange).toHaveBeenCalledExactlyOnceWith(true)
  p.onCollapsedChange.mockClear()
  view.rerender(createElement(QuickReplies, { ...p, value, collapsed: false }))
  height = 300
  act(() => resized())
  expect(p.onCollapsedChange).not.toHaveBeenCalled()
  view.rerender(
    createElement(QuickReplies, { ...p, value: { ...value, id: 'next' }, collapsed: false })
  )
  expect(p.onCollapsedChange).not.toHaveBeenCalled()
  view.unmount()
  expect(disconnect).toHaveBeenCalledOnce()
  render(createElement(QuickReplies, { ...p, value }))
  expect(p.onCollapsedChange).toHaveBeenCalledExactlyOnceWith(true)
  vi.restoreAllMocks()
})

it('auto-collapse moves focus from inside the card to the summary button', () => {
  const chat = document.createElement('div')
  let height = 1000
  Object.defineProperty(chat, 'clientHeight', { get: () => height })
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(200)
  let resized = (): void => {}
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(callback: () => void) {
        resized = callback
      }
      observe = vi.fn()
      disconnect = vi.fn()
    }
  )
  function Harness(): React.JSX.Element {
    const [collapsed, setCollapsed] = useState<boolean | undefined>(undefined)
    return createElement(QuickReplies, {
      ...props(),
      value,
      chatRef: { current: chat },
      collapsed,
      onCollapsedChange: setCollapsed
    })
  }
  const { container } = render(createElement(Harness))
  const row = rows(container)[0]
  row.focus()
  height = 400
  act(() => resized())
  const summary = container.querySelector('button[aria-expanded="false"]')
  expect(summary).not.toBeNull()
  expect(document.activeElement).toBe(summary)
  vi.restoreAllMocks()
})

it('shows only the ask-again line for a secret question after restart', () => {
  const view = render(
    createElement(QuickReplies, {
      ...props(),
      value: native({ secret: true, restored: true, question: '', replies: [] })
    })
  )
  expect(view.container.textContent).toBe(t('quickReplies.secretRestart'))
  expect(view.container.querySelectorAll('button')).toHaveLength(0)
})
