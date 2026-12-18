// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { hoverSelector, startFreeze } from '../../src/main/preview/picker/page/freeze'
import { runFrame, stubAnimationFrames } from '../fixtures/animation-frames'

describe('picker-freeze', () => {
  it('replaces :hover with the freeze attribute', () => {
    expect(hoverSelector('.a:hover > .b')).toBe('.a[data-moly-hover] > .b')
    expect(hoverSelector('&:hover')).toBe('&[data-moly-hover]')
    expect(hoverSelector(':not(:hover)')).toBe(':not([data-moly-hover])')
    expect(hoverSelector('&:is(:where(.group):hover *)')).toBe(
      '&:is(:where(.group)[data-moly-hover] *)'
    )
  })

  it('leaves strings, attribute values, escapes and other pseudo-classes alone', () => {
    expect(hoverSelector("[title=':hover']")).toBeNull()
    expect(hoverSelector('.hover\\:bg-red')).toBeNull()
    expect(hoverSelector('.a:hovered')).toBeNull()
    expect(hoverSelector('.a')).toBeNull()
    expect(hoverSelector('.a:hover[title=":hover"]')).toBe('.a[data-moly-hover][title=":hover"]')
  })

  describe('animation frames held while frozen', () => {
    beforeEach(() => {
      stubAnimationFrames()
      Object.defineProperty(document, 'getAnimations', { configurable: true, value: () => [] })
      Object.defineProperty(document, 'adoptedStyleSheets', { configurable: true, value: [] })
    })
    afterEach(() => {
      vi.unstubAllGlobals()
    })

    it('reports what it could not hold as structured reasons', () => {
      document.body.innerHTML = '<iframe></iframe><iframe></iframe>'
      const freezer = startFreeze()
      expect(freezer.report.skipped).toEqual([{ kind: 'iframe', count: 2 }])
      freezer.undo()
      document.body.innerHTML = ''
    })

    it('run after unfreeze unless the id the page was given is cancelled', () => {
      const freezer = startFreeze()
      const cancelled = vi.fn()
      const kept = vi.fn()
      const cancelledId = window.requestAnimationFrame(cancelled)
      window.requestAnimationFrame(kept)
      freezer.undo()
      window.cancelAnimationFrame(cancelledId)
      runFrame()
      expect(cancelled).not.toHaveBeenCalled()
      expect(kept).toHaveBeenCalledOnce()
    })

    it('stay cancellable until the frame that runs them, which hands back the native cancel', () => {
      const native = window.cancelAnimationFrame
      const freezer = startFreeze()
      const cancelledId = window.requestAnimationFrame(() => undefined)
      window.requestAnimationFrame(() => undefined)
      freezer.undo()
      expect(window.cancelAnimationFrame).not.toBe(native)
      window.cancelAnimationFrame(cancelledId)
      expect(window.cancelAnimationFrame).not.toBe(native)
      runFrame()
      expect(window.cancelAnimationFrame).toBe(native)
    })

    it('a freeze started before that frame keeps holding and cancelling its own frames', () => {
      const first = startFreeze()
      const early = vi.fn()
      window.requestAnimationFrame(early)
      first.undo()
      const second = startFreeze()
      const late = vi.fn()
      const lateId = window.requestAnimationFrame(late)
      runFrame()
      expect(early).toHaveBeenCalledOnce()
      window.cancelAnimationFrame(lateId)
      second.undo()
      runFrame()
      expect(late).not.toHaveBeenCalled()
    })
  })
})
