// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { endPatch, startPatch } from '../../src/main/preview/picker/page/patch'

// jsdom delivers every pending MutationObserver record in one microtask, queued by the first
// mutation; awaiting a resolved promise runs after it.
const deliverMutations = (): Promise<void> => Promise.resolve()

function lead(): HTMLParagraphElement {
  const element = document.querySelector('p')
  if (!element) throw new Error('Missing lead')
  return element
}

describe('picker-patch', () => {
  beforeEach(() => {
    document.body.innerHTML = '<p class="text-sm">Pick a plan</p>'
  })

  it('never confirms on its own change, confirms the page showing the edit, and keeps that text', async () => {
    const confirmed = vi.fn()
    const patch = startPatch(
      [lead()],
      'e1',
      { 'font-size': '1rem' },
      'Pick one',
      { classIncludes: [], text: 'Pick one' },
      confirmed
    )
    expect(lead().style.fontSize).toBe('1rem')
    expect(lead().textContent).toBe('Pick one')
    await deliverMutations()
    expect(confirmed).not.toHaveBeenCalled()
    lead().className = 'text-sm hover'
    lead().style.setProperty('opacity', '0.5')
    await deliverMutations()
    expect(confirmed).not.toHaveBeenCalled()
    const node = lead().firstChild
    if (!(node instanceof Text)) throw new Error('Missing text node')
    node.data = 'Pick one'
    await deliverMutations()
    expect(confirmed).toHaveBeenCalledTimes(1)
    endPatch(patch)
    expect(lead().getAttribute('style')).toBe('opacity: 0.5;')
    expect(lead().textContent).toBe('Pick one')
  })

  it('ignores page changes that do not show the edit, and ending restores what it changed', async () => {
    lead().setAttribute('style', 'color: red')
    const confirmed = vi.fn()
    const patch = startPatch(
      [lead()],
      'e1',
      { color: 'blue', 'padding-left': '4px' },
      'Pick one',
      { classIncludes: ['text-base'], text: null },
      confirmed
    )
    lead().className = 'text-lg'
    await deliverMutations()
    expect(confirmed).not.toHaveBeenCalled()
    lead().style.setProperty('padding-left', '8px')
    endPatch(patch)
    expect(lead().style.color).toBe('red')
    expect(lead().style.paddingLeft).toBe('8px')
    expect(lead().textContent).toBe('Pick a plan')
    lead().className = 'text-base'
    await deliverMutations()
    expect(confirmed).not.toHaveBeenCalled()
  })

  it('a text edit is confirmed only by a change to its text, not by an unrelated node', async () => {
    const confirmed = vi.fn()
    const patch = startPatch(
      [lead()],
      'e1',
      {},
      'New text',
      { classIncludes: [], text: 'New text' },
      confirmed
    )
    lead().append(document.createComment('note'))
    await deliverMutations()
    expect(confirmed).not.toHaveBeenCalled()
    endPatch(patch)
  })

  it('an edit that expects nothing the patch does not set never confirms', async () => {
    const confirmed = vi.fn()
    startPatch(
      [lead()],
      'e1',
      { padding: '1rem' },
      null,
      { classIncludes: [], text: null },
      confirmed
    )
    lead().className = 'text-base'
    lead().style.setProperty('padding', 'var(--space-4)')
    await deliverMutations()
    expect(confirmed).not.toHaveBeenCalled()
  })
})
