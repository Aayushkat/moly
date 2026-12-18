// @vitest-environment jsdom
import { act, createElement } from 'react'
import { expect, it, vi } from 'vitest'
import { MediaPart } from '../../src/renderer/src/components/aui/MediaPart'
import { MediaSession } from '../../src/renderer/src/components/aui/media-session'
import type { HiggsfieldMedia, MediaLoad } from '../../src/shared/higgsfield'
import { t } from '../../src/renderer/src/strings/t'
import { button, click, flush, get, mockMoly, render } from '../fixtures/dom'

const SRC = 'moly-media://media/s1/clip.mp4'

function shown(
  data: unknown,
  load: MediaLoad | Error
): {
  container: HTMLDivElement
  loadMedia: ReturnType<typeof vi.fn>
} {
  const loadMedia = vi.fn(async () => {
    if (load instanceof Error) throw load
    return load
  })
  mockMoly({ loadMedia })
  const { container } = render(
    createElement(MediaSession.Provider, { value: 's1' }, createElement(MediaPart, { data }))
  )
  return { container, loadMedia }
}

const video: HiggsfieldMedia = { kind: 'video', url: 'https://cdn.higgsfield.ai/clip.mp4' }

it('plays a finished video from its local file and opens it large from the corner button', async () => {
  const { container, loadMedia } = shown(video, { src: SRC })
  expect(container.textContent).toBe(t('chat.media.loading', { kind: 'video' }))
  await flush()
  expect(loadMedia).toHaveBeenCalledExactlyOnceWith('s1', video)
  const player = get(container, 'video')
  expect(player.getAttribute('src')).toBe(`${SRC}#t=0.1`)
  expect(player.controls).toBe(true)
  const pause = vi.spyOn(player, 'pause').mockImplementation(() => {})
  await click(button(container, t('chat.openVideo')))
  expect(pause).toHaveBeenCalledOnce()
  const dialog = get(container, 'dialog')
  expect(dialog.getAttribute('aria-label')).toBe(t('chat.video'))
  await act(async () => get(dialog, 'video').click())
  expect(dialog.open).toBe(true)
  await act(async () => dialog.click())
  expect(container.querySelector('dialog')).toBeNull()
})

it('plays finished audio in a compact native player', async () => {
  const audio = { kind: 'audio', url: 'https://cdn.higgsfield.ai/voice.mp3' }
  const { container } = shown(audio, { src: 'moly-media://media/s1/voice.mp3' })
  await flush()
  const player = get(container, 'audio')
  expect(player.controls).toBe(true)
  expect(player.getAttribute('src')).toBe('moly-media://media/s1/voice.mp3')
})

it('shows a finished image that opens large in the image dialog', async () => {
  const image = { kind: 'image', url: 'https://cdn.higgsfield.ai/still.png' }
  const { container } = shown(image, { src: 'moly-media://media/s1/still.png' })
  await flush()
  await click(button(container, t('chat.openImage')))
  expect(get(container, 'dialog').getAttribute('aria-label')).toBe(t('chat.image'))
})

it.each([
  [{ failure: 'failed' }, 'failed'],
  [{ failure: 'tooLarge' }, 'tooLarge'],
  [{ failure: 'refused' }, 'refused'],
  [new Error('ipc'), 'failed']
] as const)('says why a download did not happen, with the original link', async (load, line) => {
  const { container } = shown(video, load)
  await flush()
  expect(container.textContent).toBe(`${t(`chat.media.${line}`, { kind: 'video' })}${video.url}`)
  expect(get(container, 'a').getAttribute('href')).toBe(video.url)
  expect(container.querySelector('svg')?.getAttribute('aria-label')).toBe(t('status.error'))
})

it('says so when a kept file cannot be played', async () => {
  const { container } = shown(video, { src: SRC })
  await flush()
  await act(async () => get(container, 'video').dispatchEvent(new Event('error')))
  expect(container.textContent).toContain(t('chat.media.unplayable', { kind: 'video' }))
})

it('shows nothing for data that is not a Higgsfield result', async () => {
  const { container, loadMedia } = shown(
    { kind: 'video', url: 'https://foreign.test/a.mp4' },
    {
      src: SRC
    }
  )
  await flush()
  expect(container.textContent).toBe('')
  expect(loadMedia).not.toHaveBeenCalled()
})
