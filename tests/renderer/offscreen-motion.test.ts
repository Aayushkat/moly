// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { createElement, StrictMode } from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import { StatusGlyph } from '../../src/renderer/src/components/StatusGlyph'
import { LiveActivity } from '../../src/renderer/src/components/LiveActivity'
import { SkillFlowPips } from '../../src/renderer/src/components/SkillFlowPips'
import { render, reportIntersection } from '../fixtures/dom'

afterEach(() => vi.restoreAllMocks())

function glyphIn(container: ParentNode): SVGSVGElement {
  const glyph = container.querySelector('svg')
  if (!glyph) throw new Error('Missing status glyph')
  return glyph
}

it('pauses running glyphs until visible and resumes after scrolling or clipping', () => {
  const { container } = render(createElement(StatusGlyph, { state: 'running' }))
  const glyph = glyphIn(container)
  expect(glyph.hasAttribute('data-offscreen')).toBe(true)
  reportIntersection(glyph, true)
  expect(glyph.hasAttribute('data-offscreen')).toBe(false)
  reportIntersection(glyph, false)
  expect(glyph.hasAttribute('data-offscreen')).toBe(true)
  reportIntersection(glyph, true)
  expect(glyph.hasAttribute('data-offscreen')).toBe(false)
})

it('shares one observer and visibility listener and releases them with the last indicator', () => {
  const observe = vi.spyOn(IntersectionObserver.prototype, 'observe')
  const unobserve = vi.spyOn(IntersectionObserver.prototype, 'unobserve')
  const disconnect = vi.spyOn(IntersectionObserver.prototype, 'disconnect')
  const add = vi.spyOn(document, 'addEventListener')
  const remove = vi.spyOn(document, 'removeEventListener')
  const first = render(createElement(StatusGlyph, { state: 'running' }))
  const second = render(createElement(StatusGlyph, { state: 'running' }))
  expect(observe.mock.instances[0]).toBe(observe.mock.instances[1])
  expect(add.mock.calls.filter(([type]) => type === 'visibilitychange')).toHaveLength(1)
  first.unmount()
  expect(unobserve).toHaveBeenCalledTimes(1)
  expect(disconnect).not.toHaveBeenCalled()
  second.unmount()
  expect(disconnect).toHaveBeenCalledTimes(1)
  expect(remove).toHaveBeenCalledWith('visibilitychange', expect.any(Function))
})

it('unobserves and clears the paused attribute when a glyph stops running', () => {
  const unobserve = vi.spyOn(IntersectionObserver.prototype, 'unobserve')
  const observe = vi.spyOn(IntersectionObserver.prototype, 'observe')
  const { container, rerender } = render(createElement(StatusGlyph, { state: 'running' }))
  const glyph = glyphIn(container)
  rerender(createElement(StatusGlyph, { state: 'done' }))
  expect(unobserve).toHaveBeenCalledWith(glyph)
  expect(glyph.hasAttribute('data-offscreen')).toBe(false)
  reportIntersection(glyph, false)
  expect(glyph.hasAttribute('data-offscreen')).toBe(false)
  rerender(createElement(StatusGlyph, { state: 'idle' }))
  expect(observe).toHaveBeenCalledTimes(1)
})

it('marks an initially hidden window and responds to visibility changes', () => {
  const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
  const { unmount } = render(createElement(StatusGlyph, { state: 'running' }))
  expect(document.documentElement.hasAttribute('data-window-hidden')).toBe(true)
  visibility.mockReturnValue('visible')
  document.dispatchEvent(new Event('visibilitychange'))
  expect(document.documentElement.hasAttribute('data-window-hidden')).toBe(false)
  visibility.mockReturnValue('hidden')
  document.dispatchEvent(new Event('visibilitychange'))
  expect(document.documentElement.hasAttribute('data-window-hidden')).toBe(true)
  unmount()
  expect(document.documentElement.hasAttribute('data-window-hidden')).toBe(false)
})

it('observes activity roots and only running skill pips', () => {
  const observe = vi.spyOn(IntersectionObserver.prototype, 'observe')
  const pips = render(createElement(SkillFlowPips, { pips: ['passed', 'running', 'waiting'] }))
  expect(observe).toHaveBeenCalledTimes(1)
  expect(observe).toHaveBeenCalledWith(pips.container.querySelectorAll('i')[1])
  const activity = render(createElement(LiveActivity, { activity: { label: 'Working' } }))
  expect(observe).toHaveBeenCalledWith(activity.container.querySelector('[data-live-activity]'))
})

it('cleans up and reattaches refs under StrictMode', () => {
  const { container, unmount } = render(
    createElement(StrictMode, null, createElement(StatusGlyph, { state: 'running' }))
  )
  const glyph = glyphIn(container)
  reportIntersection(glyph, true)
  expect(glyph.hasAttribute('data-offscreen')).toBe(false)
  unmount()
  expect(glyph.hasAttribute('data-offscreen')).toBe(false)
})

it('pauses marked elements, descendants and carets while reduced motion disables animation', () => {
  const css = readFileSync('src/renderer/src/main.css', 'utf8')
  const pausedRule =
    css.split('}').find((rule) => rule.includes('animation-play-state: paused')) ?? ''
  for (const selector of [
    '[data-offscreen]',
    '[data-offscreen] *',
    '[data-offscreen]::after',
    '[data-offscreen] *::after',
    ':root[data-window-hidden] *',
    ':root[data-window-hidden] *::after'
  ]) {
    expect(
      pausedRule
        .split('{')[0]
        .split(',')
        .map((value) => value.trim())
    ).toContain(selector)
  }
  expect(pausedRule).toContain('animation-play-state: paused !important')
  expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\)[\s\S]*?animation: none !important/)
})
