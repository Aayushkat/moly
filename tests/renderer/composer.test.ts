// @vitest-environment jsdom
import { act, createElement, useState, type ComponentProps } from 'react'
import { beforeEach, expect, it, vi } from 'vitest'
import { Composer, type ChipActions } from '../../src/renderer/src/components/aui/Composer'
import { render, get, button, click } from '../fixtures/dom'

const draft = vi.hoisted(() => ({ text: '' }))
beforeEach(() => {
  draft.text = ''
})

vi.mock('@assistant-ui/react', () => ({
  useAui: () => ({ composer: () => ({ setText: vi.fn() }) }),
  useAuiState: (select: (state: { composer: { isEmpty: boolean; text: string } }) => unknown) =>
    select({ composer: { isEmpty: draft.text === '', text: draft.text } }),
  ComposerPrimitive: {
    Root: 'div',
    Input: (inputProps: ComponentProps<'textarea'>) =>
      createElement('textarea', {
        ref: inputProps.ref,
        onPaste: inputProps.onPaste,
        onCopy: inputProps.onCopy,
        onCut: inputProps.onCut,
        onInput: inputProps.onInput,
        onKeyDown: inputProps.onKeyDown
      }),
    Send: 'button'
  }
}))

const chipActions = (overrides: Partial<ChipActions> = {}): ChipActions => ({
  attach: vi.fn(() => null),
  attachOffer: vi.fn(() => null),
  dismissOffer: vi.fn(),
  handleImagePaste: vi.fn(),
  pasteFile: vi.fn(),
  remove: vi.fn(),
  edit: vi.fn((text: string) => text),
  prune: vi.fn((text: string) => text),
  hold: vi.fn(),
  pasteHeld: vi.fn(() => null),
  pasteText: vi.fn(() => null),
  dismissRemoved: vi.fn(),
  ...overrides
})

const props = (
  overrides: Partial<ComponentProps<typeof Composer>> = {}
): ComponentProps<typeof Composer> => ({
  images: [],
  chips: chipActions(),
  offer: null,
  removed: null,
  placeholder: '',
  autoFocus: false,
  onAutoFocusHandled: vi.fn(),
  running: false,
  onStop: vi.fn(),
  agent: 'claude',
  skills: null,
  onOpenSkills: vi.fn(),
  children: null,
  ...overrides
})

it('attaches the images of a paste at the cursor and leaves the clipboard text out', () => {
  const chips = chipActions()
  const { container } = render(createElement(Composer, props({ chips })))
  const files = [new File(['image'], 'paste.png', { type: 'image/png' })]
  const event = new Event('paste', { bubbles: true, cancelable: true })
  Object.defineProperty(event, 'clipboardData', {
    value: { files, getData: (format: string) => (format === 'text/plain' ? 'Keep this text' : '') }
  })
  act(() => get(container, 'textarea').dispatchEvent(event))
  expect(chips.attach).toHaveBeenCalledExactlyOnceWith(files, { start: 0, end: 0 })
  expect(event.defaultPrevented).toBe(true)
  expect(chips.handleImagePaste).toHaveBeenCalledOnce()
})

it('routes Finder paste to the shared attachment path and prevents the filename paste', () => {
  const chips = chipActions()
  const { container, rerender } = render(createElement(Composer, props({ chips })))
  const event = new Event('paste', { bubbles: true, cancelable: true })
  Object.defineProperty(event, 'clipboardData', {
    value: {
      files: [],
      getData: (format: string) =>
        format === 'text/uri-list' ? 'file:///picture.png' : 'picture.png'
    }
  })
  act(() => get(container, 'textarea').dispatchEvent(event))
  expect(event.defaultPrevented).toBe(true)
  expect(chips.pasteFile).toHaveBeenCalledExactlyOnceWith(
    expect.any(Function),
    expect.any(Function)
  )
  const getSelection = vi.mocked(chips.pasteFile).mock.calls[0][0]
  const textarea = get(container, 'textarea')
  textarea.value = 'later'
  textarea.setSelectionRange(3, 3)
  expect(getSelection()).toEqual({ start: 3, end: 3 })
  rerender(createElement(Composer, props({ chips, images: [image] })))
  textarea.value = 'see [Image #1]'
  textarea.setSelectionRange(6, 6)
  expect(getSelection()).toEqual({ start: 14, end: 14 })
  expect(chips.handleImagePaste).not.toHaveBeenCalled()
  expect(chips.attach).not.toHaveBeenCalled()
})

it('a paste with hidden characters goes in cleaned; a clean one is left to the text box', () => {
  const chips = chipActions({
    pasteText: vi.fn((pasted: string) => (pasted === 'clean' ? null : 3))
  })
  const { container } = render(createElement(Composer, props({ chips })))
  const paste = (text: string): Event => {
    const event = new Event('paste', { bubbles: true, cancelable: true })
    Object.defineProperty(event, 'clipboardData', {
      value: { files: [], getData: (format: string) => (format === 'text/plain' ? text : '') }
    })
    act(() => get(container, 'textarea').dispatchEvent(event))
    return event
  }
  expect(paste('a\u200Bbc').defaultPrevented).toBe(true)
  expect(chips.pasteText).toHaveBeenLastCalledWith('a\u200Bbc', { start: 0, end: 0 })
  expect(paste('clean').defaultPrevented).toBe(false)
  expect(chips.pasteHeld).toHaveBeenCalledTimes(2)
})

it('shows Stop only during work and stops the current turn', async () => {
  const onStop = vi.fn()
  const view = render(createElement(Composer, props({ running: false, onStop })))
  expect(view.container.querySelector('[aria-label="Stop"]')).toBeNull()
  view.rerender(createElement(Composer, props({ running: true, onStop })))
  await click(button(view.container, 'Stop'))
  expect(onStop).toHaveBeenCalledOnce()
  view.rerender(createElement(Composer, props({ running: false, onStop })))
  expect(view.container.querySelector('[aria-label="Stop"]')).toBeNull()
})

const image = { id: 'a', name: 'a.png', image: null }

function key(textarea: HTMLTextAreaElement, name: string, start: number, end = start): Event {
  textarea.setSelectionRange(start, end)
  const event = new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true })
  act(() => textarea.dispatchEvent(event))
  return event
}

it.each([
  ['Backspace', 14, 'see  now'],
  ['Delete', 4, 'see  now']
])('%s next to a chip deletes the whole chip', (name, caret, expected) => {
  const chips = chipActions()
  const { container } = render(createElement(Composer, props({ chips, images: [image] })))
  const textarea = get(container, 'textarea') as HTMLTextAreaElement
  textarea.value = 'see [Image #1] now'
  expect(key(textarea, name, caret).defaultPrevented).toBe(true)
  expect(chips.edit).toHaveBeenCalledExactlyOnceWith(expected)
})

it('Backspace elsewhere is left to the text box', () => {
  const chips = chipActions()
  const { container } = render(createElement(Composer, props({ chips, images: [image] })))
  const textarea = get(container, 'textarea') as HTMLTextAreaElement
  textarea.value = 'see [Image #1] now'
  expect(key(textarea, 'Backspace', 2).defaultPrevented).toBe(false)
  expect(key(textarea, 'Backspace', 4, 15).defaultPrevented).toBe(false)
  expect(chips.edit).not.toHaveBeenCalled()
})

it('copying or cutting chips holds them, and pasting that text brings the images back', () => {
  const chips = chipActions({ pasteHeld: vi.fn(() => 9) })
  const { container } = render(createElement(Composer, props({ chips, images: [image] })))
  const textarea = get(container, 'textarea') as HTMLTextAreaElement
  textarea.value = 'see [Image #1] now'
  textarea.setSelectionRange(4, 14)
  act(() => textarea.dispatchEvent(new Event('cut', { bubbles: true })))
  expect(chips.hold).toHaveBeenCalledExactlyOnceWith('[Image #1]')
  const event = new Event('paste', { bubbles: true, cancelable: true })
  Object.defineProperty(event, 'clipboardData', {
    value: { files: [], getData: (format: string) => (format === 'text/plain' ? '[Image #1]' : '') }
  })
  act(() => textarea.dispatchEvent(event))
  expect(chips.pasteHeld).toHaveBeenCalledExactlyOnceWith('[Image #1]', { start: 4, end: 14 })
  expect(event.defaultPrevented).toBe(true)
})

it('moves a caret that lands inside a chip out of it', () => {
  const { container } = render(createElement(Composer, props({ images: [image] })))
  const textarea = get(container, 'textarea') as HTMLTextAreaElement
  textarea.value = 'see [Image #1] now'
  textarea.focus()
  textarea.setSelectionRange(8, 8)
  act(() => void document.dispatchEvent(new Event('selectionchange')))
  expect(textarea.selectionStart).toBe(14)
  textarea.setSelectionRange(6, 20)
  act(() => void document.dispatchEvent(new Event('selectionchange')))
  expect([textarea.selectionStart, textarea.selectionEnd]).toEqual([4, 18])
})

it('shows each thumbnail with its number', () => {
  const second = { id: 'b', name: 'b.png', image: null }
  const { container } = render(createElement(Composer, props({ images: [image, second] })))
  expect(container.textContent).toContain('#1')
  expect(container.textContent).toContain('#2')
})

const offer = { key: 'shot', width: 1440, height: 900, bytes: new Uint8Array([137, 80, 78, 71]) }

it.each(['insertText', 'insertFromPaste'])(
  '%s hides the clipboard offer on the first edit',
  (inputType) => {
    const dismissOffer = vi.fn()
    function OfferedComposer(): React.JSX.Element {
      const [currentOffer, setOffer] = useState<typeof offer | null>(offer)
      return createElement(
        Composer,
        props({
          offer: currentOffer,
          chips: chipActions({
            dismissOffer: () => {
              dismissOffer()
              setOffer(null)
            }
          })
        })
      )
    }
    const { container } = render(createElement(OfferedComposer))
    const textarea = get(container, 'textarea')
    expect(container.textContent).toContain('Screenshot in your clipboard')
    textarea.value = 'a'
    act(() =>
      textarea.dispatchEvent(new InputEvent('input', { bubbles: true, inputType, data: 'a' }))
    )
    expect(dismissOffer).toHaveBeenCalledOnce()
    expect(container.textContent).not.toContain('Screenshot in your clipboard')
    textarea.value = 'ab'
    act(() =>
      textarea.dispatchEvent(new InputEvent('input', { bubbles: true, inputType, data: 'b' }))
    )
    expect(dismissOffer).toHaveBeenCalledOnce()
  }
)

it('keeps the offer when arrow keys move the caret or text is set from outside', () => {
  const chips = chipActions()
  const { container, rerender } = render(createElement(Composer, props({ chips, offer })))
  const textarea = get(container, 'textarea')
  key(textarea, 'ArrowLeft', 0)
  key(textarea, 'ArrowRight', 0)
  draft.text = 'text from outside'
  textarea.value = draft.text
  rerender(createElement(Composer, props({ chips, offer })))
  expect(chips.prune).toHaveBeenLastCalledWith(draft.text)
  expect(chips.dismissOffer).not.toHaveBeenCalled()
  expect(container.textContent).toContain('Screenshot in your clipboard')
})

it('offers the clipboard screenshot without taking the caret, and Attach puts it at the caret', () => {
  const chips = chipActions({ attachOffer: vi.fn(() => 7) })
  const { container, rerender } = render(createElement(Composer, props({ chips })))
  const textarea = get(container, 'textarea')
  textarea.value = 'see it'
  textarea.focus()
  textarea.setSelectionRange(3, 3)
  rerender(createElement(Composer, props({ chips, offer })))
  expect(container.textContent).toContain('Screenshot in your clipboard')
  expect(container.textContent).toContain('1440 × 900 px')
  expect(get(container, 'img').src).toBe('data:image/png;base64,iVBORw==')
  expect(document.activeElement).toBe(textarea)
  expect(textarea.selectionStart).toBe(3)

  const attach = button(container, 'Attach')
  attach.focus()
  act(() => attach.click())
  expect(chips.attachOffer).toHaveBeenCalledExactlyOnceWith({ start: 3, end: 3 })
  expect(document.activeElement).toBe(textarea)
})

it('× hides the offer through the store and hands focus back to the text box', () => {
  const chips = chipActions()
  const { container } = render(createElement(Composer, props({ chips, offer })))
  const dismiss = button(container, 'Do not offer this screenshot')
  dismiss.focus()
  act(() => dismiss.click())
  expect(chips.dismissOffer).toHaveBeenCalledOnce()
  expect(chips.attachOffer).not.toHaveBeenCalled()
  expect(document.activeElement).toBe(get(container, 'textarea'))
})
