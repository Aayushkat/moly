// @vitest-environment jsdom
import { createElement } from 'react'
import { expect, it, vi } from 'vitest'
import { QuitOfferBar, QuitWorkCard } from '../../src/renderer/src/components/QuitOffer'
import { ChatView } from '../../src/renderer/src/components/ChatView'
import { useMoly } from '../../src/renderer/src/store'
import { defaultState } from '../../src/main/store'
import { plural, t } from '../../src/renderer/src/strings/t'
import {
  button,
  click,
  mockMoly,
  render,
  stubResizeObserver,
  stubScrollIntoView
} from '../fixtures/dom'
import { sessionOf, taskOf } from '../fixtures/session'

it('offers the sessions stopped by a quit once, until resumed or put off', async () => {
  const resumeAll = vi.fn(async () => {})
  mockMoly({ resumeQuitWork: resumeAll })
  const state = defaultState()
  state.sessions = [
    sessionOf('a', { quitWork: [] }),
    sessionOf('b', { quitWork: ['- npm run watch'] }),
    sessionOf('archived', { quitWork: [], archivedAt: '2026-01-01T00:00:00Z' }),
    sessionOf('idle')
  ]
  const { container } = render(createElement(QuitOfferBar, { state }))
  expect(container.textContent).toContain(plural('quitOffer.stopped', 2))
  await click(button(container, t('quitOffer.resumeAll')))
  expect(resumeAll).toHaveBeenCalledWith()
  await click(button(container, t('quitOffer.notNow')))
  expect(container.textContent).toBe('')
  const none = render(createElement(QuitOfferBar, { state: defaultState() }))
  expect(none.container.textContent).toBe('')
})

it('shows a session its stopped work with its own Resume', async () => {
  const resume = vi.fn(async () => {})
  mockMoly({ resumeQuitWork: resume })
  const session = sessionOf('b', { quitWork: ['- npm run watch'] })
  const { container } = render(createElement(QuitWorkCard, { session }))
  expect(container.textContent).toContain(t('quitOffer.session'))
  expect(container.textContent).toContain('- npm run watch')
  await click(button(container, t('quitOffer.resume')))
  expect(resume).toHaveBeenCalledWith('b')
  const plain = render(createElement(QuitWorkCard, { session: sessionOf('c') }))
  expect(plain.container.textContent).toBe('')
})

it('leaves the held continue prompt out of the queue while the card stands for it', () => {
  stubResizeObserver()
  stubScrollIntoView()
  mockMoly({
    openSession: async () => {},
    getOptions: async () => [],
    getSessionIdentity: async () => null
  })
  const state = defaultState()
  state.tasks = [taskOf('task')]
  state.sessions = [sessionOf('s', { taskId: 'task', quitWork: [] })]
  state.pendingPrompts = (['continue', 'user'] as const).map((origin) => ({
    id: origin,
    sessionId: 's',
    text: `${origin} text`,
    status: 'queued',
    createdAt: '',
    origin,
    fromSessionId: null,
    startsTurn: true,
    images: []
  }))
  useMoly.setState({ ...useMoly.getInitialState(), state }, true)
  const { container } = render(createElement(ChatView, { state, sessionId: 's' }))
  expect(container.textContent).toContain(t('quitOffer.session'))
  expect(container.textContent).toContain('user text')
  expect(container.textContent).not.toContain('continue text')
})
