// @vitest-environment jsdom
import { createElement, type ReactElement } from 'react'
import { beforeEach, expect, it, vi } from 'vitest'
import { OrchestratorPanel } from '../../src/renderer/src/components/OrchestratorPanel'
import { render } from '../fixtures/dom'

const scrollIntoView = vi.fn()
const cancel = vi.fn()
const animate = vi.fn(() => ({ cancel }))

function reduceMotion(reduce: boolean): void {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: reduce && query === '(prefers-reduced-motion: reduce)'
  }))
}

beforeEach(() => {
  vi.clearAllMocks()
  Object.assign(HTMLElement.prototype, { scrollIntoView, animate })
  // jsdom has no CSS namespace; the task ids here need no escaping.
  vi.stubGlobal('CSS', { escape: (value: string) => value })
  reduceMotion(false)
})

function panel(shown: { taskId: string } | null): ReactElement {
  const props = {
    shown,
    view: 'work' as const,
    onView: () => {},
    onClose: () => {},
    children: [
      createElement('div', { key: 'other', 'data-orchestrator-task': 'other' }),
      createElement('div', { key: 'chart', 'data-orchestrator-task': 'chart' })
    ]
  }
  return createElement(OrchestratorPanel, props)
}

it('brings the shown task into view and marks it for 1.8 seconds', () => {
  const { container } = render(panel({ taskId: 'chart' }))
  const row = container.querySelector('[data-orchestrator-task="chart"]')
  expect(scrollIntoView).toHaveBeenCalledExactlyOnceWith({ block: 'nearest' })
  expect(scrollIntoView.mock.contexts[0]).toBe(row)
  expect(animate).toHaveBeenCalledExactlyOnceWith(
    expect.any(Array),
    expect.objectContaining({ duration: 1800 })
  )
  expect(animate.mock.contexts[0]).toBe(row)
})

it('marks the task again when it is shown again, ending the mark before', () => {
  const { rerender } = render(panel({ taskId: 'chart' }))
  rerender(panel({ taskId: 'chart' }))
  expect(cancel).toHaveBeenCalledOnce()
  expect(animate).toHaveBeenCalledTimes(2)
  expect(scrollIntoView).toHaveBeenCalledTimes(2)
})

it('only scrolls to the task when the author asks for reduced motion', () => {
  reduceMotion(true)
  render(panel({ taskId: 'chart' }))
  expect(scrollIntoView).toHaveBeenCalledOnce()
  expect(animate).not.toHaveBeenCalled()
})

it('does nothing with no task shown or a task not in the panel', () => {
  const { rerender } = render(panel(null))
  rerender(panel({ taskId: 'gone' }))
  expect(scrollIntoView).not.toHaveBeenCalled()
  expect(animate).not.toHaveBeenCalled()
})
