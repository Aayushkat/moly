// @vitest-environment jsdom
import { createElement } from 'react'
import { beforeEach, expect, it, vi } from 'vitest'
import { SecretRequests } from '../../src/renderer/src/components/SecretRequestCard'
import { button, change, click, flush, get, mockMoly, render } from '../fixtures/dom'
import type { MolyEvent, SecretRequest, SecretRequestAnswer } from '../../src/shared/types'

const VALUE = 'sk-test-value'
const request: SecretRequest = {
  id: 'request',
  sessionId: 'session',
  projectId: 'project',
  names: ['STRIPE_SECRET_KEY', 'SENTRY_AUTH_TOKEN'],
  purpose: 'Run the payment tests <b>now</b>'
}

let listener: (event: MolyEvent) => void
let resolveSecretRequest: ReturnType<typeof vi.fn<Window['moly']['resolveSecretRequest']>>

beforeEach(() => {
  listener = () => {}
  resolveSecretRequest = vi.fn<Window['moly']['resolveSecretRequest']>()
  mockMoly({
    readSecretRequests: async () => [request, { ...request, id: 'other', sessionId: 'other' }],
    resolveSecretRequest,
    onEvent: (callback: (event: MolyEvent) => void) => {
      listener = callback
      return () => {}
    }
  })
})

// The main process drops the request from the pending list before it answers the call.
function answerWith(answers: SecretRequestAnswer[]): void {
  resolveSecretRequest.mockImplementation(async () => {
    listener({ type: 'secret-requests', requests: [] })
    return answers
  })
}

async function renderCard(): Promise<HTMLElement> {
  const { container } = render(
    createElement(SecretRequests, { sessionId: 'session', agent: 'Claude' })
  )
  await flush()
  return container
}

const field = (container: HTMLElement, name: string): HTMLInputElement =>
  get(
    container,
    `input[id="${[...container.querySelectorAll('label')].find((label) => label.textContent === name)?.htmlFor}"]`
  )

it('shows only this session’s request: the reason as text and one masked field per name', async () => {
  const container = await renderCard()
  expect(container.querySelectorAll('[role="group"]')).toHaveLength(1)
  expect(get(container, 'form[role="group"]').getAttribute('aria-label')).toBe(
    'Claude wants 2 secrets'
  )
  expect(get(container, 'q').textContent).toBe(request.purpose)
  expect(container.querySelector('q b')).toBeNull()
  for (const name of request.names) expect(field(container, name).type).toBe('password')
  expect(button(container, 'Save').disabled).toBe(true)

  await click(button(container, 'Show STRIPE_SECRET_KEY'))
  expect(field(container, 'STRIPE_SECRET_KEY').type).toBe('text')
  expect(field(container, 'SENTRY_AUTH_TOKEN').type).toBe('password')
  expect(button(container, 'Show STRIPE_SECRET_KEY').getAttribute('aria-pressed')).toBe('true')
  await click(button(container, 'Show STRIPE_SECRET_KEY'))
  expect(field(container, 'STRIPE_SECRET_KEY').type).toBe('password')
})

it('saves the typed values, folds into a saved line and keeps no value in the DOM', async () => {
  answerWith([
    { name: 'STRIPE_SECRET_KEY', status: 'saved' },
    { name: 'SENTRY_AUTH_TOKEN', status: 'declined' }
  ])
  const container = await renderCard()
  await change(field(container, 'STRIPE_SECRET_KEY'), VALUE)
  await click(button(container, 'Save'))
  expect(resolveSecretRequest).toHaveBeenCalledWith('request', { STRIPE_SECRET_KEY: VALUE })
  expect(container.querySelector('[role="group"]')).toBeNull()
  expect(container.textContent).toContain(
    'STRIPE_SECRET_KEY saved. New sessions in this project get it; restart this session to hand it over.'
  )
  expect(container.textContent).toContain('Declined. The agent was told no for SENTRY_AUTH_TOKEN')
  expect(container.innerHTML).not.toContain(VALUE)
})

it('declines without sending a value', async () => {
  answerWith(request.names.map((name) => ({ name, status: 'declined' as const })))
  const container = await renderCard()
  await change(field(container, 'STRIPE_SECRET_KEY'), VALUE)
  await click(button(container, 'Decline'))
  expect(resolveSecretRequest).toHaveBeenCalledWith('request', null)
  expect(container.textContent).toContain(
    'Declined. The agent was told no for STRIPE_SECRET_KEY, SENTRY_AUTH_TOKEN and carries on.'
  )
  expect(container.innerHTML).not.toContain(VALUE)
})

it('keeps the card and the typed value when the value is refused, and shows a failed save', async () => {
  resolveSecretRequest.mockRejectedValueOnce(new Error('STRIPE_SECRET_KEY: one line only'))
  const container = await renderCard()
  await change(field(container, 'STRIPE_SECRET_KEY'), VALUE)
  await click(button(container, 'Save'))
  expect(container.querySelector('[role="alert"]')?.textContent).toContain(
    'STRIPE_SECRET_KEY: one line only'
  )
  expect(field(container, 'STRIPE_SECRET_KEY').value).toBe(VALUE)

  answerWith([
    { name: 'STRIPE_SECRET_KEY', status: 'failed', message: 'Keychain denied access.' },
    { name: 'SENTRY_AUTH_TOKEN', status: 'declined' }
  ])
  await click(button(container, 'Save'))
  expect(container.querySelector('[role="group"]')).toBeNull()
  expect(container.querySelector('[role="alert"]')?.textContent).toBe('Keychain denied access.')
})
