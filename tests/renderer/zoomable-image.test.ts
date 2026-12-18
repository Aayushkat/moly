// @vitest-environment jsdom
import { act, createElement } from 'react'
import { expect, it } from 'vitest'
import { ZoomableImage } from '../../src/renderer/src/components/aui/ZoomableImage'
import { chatZoomStyle } from '../../src/shared/chat-text-size'
import { t } from '../../src/renderer/src/strings/t'
import { button, click, render } from '../fixtures/dom'

const SRC = 'data:image/png;base64,AAAA'

it('a click on a chat image opens it full size; a click on it closes it', async () => {
  const { container } = render(createElement(ZoomableImage, { src: SRC, className: 'max-h-80' }))
  expect(container.querySelector('dialog')).toBeNull()
  await click(button(container, t('chat.openImage')))
  const dialog = container.querySelector('dialog')
  expect(dialog?.open).toBe(true)
  expect(dialog?.querySelector('img')?.getAttribute('src')).toBe(SRC)
  await act(async () => dialog?.click())
  expect(container.querySelector('dialog')).toBeNull()
})

it('Esc closes the full-size image', async () => {
  const { container } = render(createElement(ZoomableImage, { src: SRC, className: '' }))
  await click(button(container, t('chat.openImage')))
  await act(async () => {
    container.querySelector('dialog')?.close()
  })
  expect(container.querySelector('dialog')).toBeNull()
})

it('chat zoom style sets the zoom and the --chat-zoom its dialogs undo', () => {
  for (const size of [80, 100, 200])
    expect(chatZoomStyle(size)).toEqual({ zoom: size / 100, '--chat-zoom': size / 100 })
})
