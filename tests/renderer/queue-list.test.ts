// @vitest-environment jsdom
import { act, createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, onTestFinished, vi } from 'vitest'
import type { PendingPrompt, TurnOrigin } from '../../src/shared/types'
import { handoverTitle } from '../../src/renderer/src/handover-title'
import { QueueList } from '../../src/renderer/src/components/QueueList'
import { button, click, mockMoly, render, get } from '../fixtures/dom'
import { t } from '../../src/renderer/src/strings/t'
import { useMoly } from '../../src/renderer/src/store'

function prompt(origin: TurnOrigin): PendingPrompt {
  return {
    id: origin,
    sessionId: 's',
    text: origin,
    status: 'queued',
    createdAt: '',
    origin,
    fromSessionId: null,
    startsTurn: false,
    images: []
  }
}

it('labels queued resumes, helper tasks and handoffs by origin', () => {
  const prompts = [prompt('continue'), prompt('spawn'), prompt('transfer'), prompt('handoff')]
  const html = renderToStaticMarkup(
    createElement(QueueList, { sessionId: 's', prompts, canSteer: false })
  )
  expect(html.split(t('queue.continue'))).toHaveLength(2)
  expect(html.split(t('queue.spawn'))).toHaveLength(2)
  expect(html.split(t('queue.handoff'))).toHaveLength(3)
})

it('offers deletion for a queued handover', () => {
  const html = renderToStaticMarkup(
    createElement(QueueList, { sessionId: 's', prompts: [prompt('handover')], canSteer: false })
  )
  expect(html).toContain(`aria-label="${t('queue.delete')}"`)
})

const markdown = '# Full handover\n\n- First step\n- Last step\n\n```ts\nconst done = true\n```'

it('expands the full queued handover with headings, lists and code without a raw tooltip', async () => {
  const view = render(
    createElement(QueueList, {
      sessionId: 's',
      prompts: [{ ...prompt('handover'), text: markdown }],
      canSteer: false
    })
  )
  const toggle = get(view.container, 'button[aria-expanded]')
  expect(toggle.hasAttribute('title')).toBe(false)
  expect(toggle.textContent).toBe('Full handover')
  expect(toggle.querySelector('svg')).not.toBeNull()
  expect(get(view.container, 'ol').classList.contains('max-h-40')).toBe(true)
  await click(toggle)
  expect(get(view.container, 'ol').classList.contains('max-h-40')).toBe(false)
  const body = view.container.querySelector('h1')?.closest('.max-h-\\[50vh\\]')
  expect(body?.className).toContain('overflow-y-auto')
  expect(body?.className).toContain('text-xs text-fg-2')
  expect(body?.className).toContain('pr-2')
  expect(toggle.querySelector('svg')?.classList.contains('rotate-90')).toBe(true)
  expect(view.container.querySelector('h1')?.textContent).toBe('Full handover')
  expect(view.container.querySelectorAll('ul li')).toHaveLength(2)
  expect(view.container.querySelector('pre code')?.textContent).toContain('const done = true')
})

it.each(['save', 'cancel', 'unmount'] as const)(
  'holds a handover edit until %s',
  async (action) => {
    mockMoly({
      setPromptEditing: vi.fn().mockResolvedValue(undefined),
      editPrompt: vi.fn().mockResolvedValue(undefined)
    })
    const view = render(
      createElement(QueueList, {
        sessionId: 's',
        prompts: [{ ...prompt('handover'), text: markdown }],
        canSteer: false
      })
    )
    await click(button(view.container, t('queue.edit')))
    expect(window.moly.setPromptEditing).toHaveBeenCalledWith('s', 'handover', true)
    expect(get(view.container, 'textarea').value).toBe(markdown)
    expect(get(view.container, 'ol').classList.contains('max-h-40')).toBe(false)
    expect(get(view.container, 'textarea').className).toContain('[field-sizing:content]')
    expect(get(view.container, 'textarea').className).toContain('max-h-[50vh]')
    expect(get(view.container, 'textarea').classList.contains('num')).toBe(true)
    if (action === 'unmount') view.unmount()
    else await click(button(view.container, t(action === 'save' ? 'queue.save' : 'common.cancel')))
    if (action === 'save')
      expect(window.moly.editPrompt).toHaveBeenCalledWith('s', 'handover', markdown)
    else expect(window.moly.setPromptEditing).toHaveBeenLastCalledWith('s', 'handover', false)
  }
)

it('deletes an expanded queued handover', async () => {
  mockMoly({ deletePrompt: vi.fn().mockResolvedValue(undefined) })
  const view = render(
    createElement(QueueList, {
      sessionId: 's',
      prompts: [prompt('handover')],
      canSteer: false
    })
  )
  await click(get(view.container, 'button[aria-expanded]'))
  await click(button(view.container, t('queue.delete')))
  expect(window.moly.deletePrompt).toHaveBeenCalledWith('s', 'handover')
})

it.each([
  ['# Heading\n\nBody', 'Heading'],
  ['### Heading ###\nBody', 'Heading'],
  ['Plain title\nBody', 'Plain title'],
  ['', '']
])('extracts handover title from %s', (text, title) => {
  expect(handoverTitle(text)).toBe(title)
})

it('releases a handover before switching to another row', async () => {
  const release = Promise.withResolvers<void>()
  mockMoly({
    setPromptEditing: vi.fn().mockResolvedValueOnce(undefined).mockReturnValueOnce(release.promise)
  })
  const view = render(
    createElement(QueueList, {
      sessionId: 's',
      prompts: [prompt('handover'), prompt('user')],
      canSteer: false
    })
  )
  const rows = view.container.querySelectorAll('li')
  await click(button(rows[0], t('queue.edit')))
  expect(button(rows[1], t('queue.edit')).disabled).toBe(false)
  await click(button(rows[1], t('queue.edit')))
  expect(window.moly.setPromptEditing).toHaveBeenLastCalledWith('s', 'handover', false)
  expect(get(view.container, 'textarea').value).toBe('handover')
  await act(async () => release.resolve())
  expect(get(view.container, 'textarea').value).toBe('user')
})

it.each(['reject', 'unmount'] as const)('cleans up a pending edit hold on %s', async (action) => {
  const hold = Promise.withResolvers<void>()
  mockMoly({
    setPromptEditing: vi.fn().mockReturnValueOnce(hold.promise).mockResolvedValue(undefined)
  })
  const view = render(
    createElement(QueueList, { sessionId: 's', prompts: [prompt('handover')], canSteer: false })
  )
  await click(button(view.container, t('queue.edit')))
  if (action === 'reject') await act(async () => hold.reject(new Error('Hold failed')))
  view.unmount()
  if (action === 'reject') expect(window.moly.setPromptEditing).toHaveBeenCalledTimes(1)
  else {
    expect(window.moly.setPromptEditing).toHaveBeenLastCalledWith('s', 'handover', false)
    await act(async () => hold.resolve())
  }
})

it('shows a queued message sender and first line without the envelope', () => {
  const text = t('comms.envelope', {
    label: 'Reviewer',
    id: 'sender',
    taskTitle: 'Work',
    text: 'Ready\nDetails'
  })
  const { container } = render(
    createElement(QueueList, {
      sessionId: 's',
      prompts: [{ ...prompt('message'), text }],
      canSteer: false
    })
  )
  expect(container.textContent).toContain('Reviewer · Ready')
  expect(container.textContent).not.toContain('Message from another session')
  expect(container.textContent).not.toContain('Details')
})

const queuedMessage = {
  ...prompt('message'),
  text: t('comms.envelope', {
    label: 'Main orchestrator',
    id: 'sender',
    taskTitle: 'Review',
    text: 'From Main orchestrator · Review the plan — got it…\n\n# Details\n\n- Step\n\n```ts\nconst done = true\n```'
  })
}

it('expands and folds the full queued message as Markdown', async () => {
  const { container } = render(
    createElement(QueueList, {
      sessionId: 's',
      prompts: [queuedMessage],
      canSteer: false
    })
  )
  const toggle = get(container, 'button[aria-expanded]')
  await click(toggle)
  expect(container.querySelector('h1')?.textContent).toBe('Details')
  expect(container.querySelector('ul li')?.textContent).toBe('Step')
  expect(container.querySelector('pre code')?.textContent).toContain('const done = true')
  await click(toggle)
  expect(container.querySelector('h1')).toBeNull()
})

it('names the sender once and explains when a queued message is sent on hover', () => {
  const { container } = render(
    createElement(QueueList, {
      sessionId: 's',
      prompts: [queuedMessage],
      canSteer: false
    })
  )
  expect(get(container, 'button[aria-expanded]').textContent).toBe(
    'Main orchestrator · Review the plan — got it…'
  )
  expect(get(container, 'button[aria-expanded]').title).toBe('Waits for your next message')
  expect(get(container, 'li').hasAttribute('title')).toBe(false)
  expect(button(container, t('queue.sendNow')).hasAttribute('title')).toBe(false)
})

it.each(['send', 'delete'] as const)(
  'allows the operator to %s a queued message',
  async (action) => {
    mockMoly({
      sendQueuedMessage: vi.fn().mockResolvedValue(undefined),
      deletePrompt: vi.fn().mockResolvedValue(undefined)
    })
    const { container } = render(
      createElement(QueueList, {
        sessionId: 's',
        prompts: [queuedMessage],
        canSteer: false
      })
    )
    await click(button(container, action === 'send' ? 'Send now' : t('queue.delete')))
    expect(
      action === 'send' ? window.moly.sendQueuedMessage : window.moly.deletePrompt
    ).toHaveBeenCalledWith('s', 'message')
  }
)

it.each(['send', 'delete'] as const)('reports a queued message %s failure', async (action) => {
  const failure = t('errors.promptNotEditable')
  useMoly.setState({ actionErrors: {} })
  mockMoly({
    sendQueuedMessage: vi.fn().mockRejectedValue(new Error(failure)),
    deletePrompt: vi.fn().mockRejectedValue(new Error(failure))
  })
  const { container } = render(
    createElement(QueueList, { sessionId: 's', prompts: [queuedMessage], canSteer: false })
  )
  const control = button(container, t(action === 'send' ? 'queue.sendNow' : 'queue.delete'))
  await click(control)
  expect(useMoly.getState().actionErrors.s).toBe(failure)
  expect(control.disabled).toBe(false)
})

it('puts a paste with hidden characters into the edit field cleaned and says so until dismissed', async () => {
  const view = render(
    createElement(QueueList, { sessionId: 's', prompts: [prompt('user')], canSteer: false })
  )
  await click(button(view.container, t('queue.edit')))
  const field = get(view.container, 'textarea')
  const paste = (text: string): Event => {
    const event = new Event('paste', { bubbles: true, cancelable: true })
    Object.defineProperty(event, 'clipboardData', {
      value: { getData: (format: string) => (format === 'text/plain' ? text : '') }
    })
    act(() => field.dispatchEvent(event))
    return event
  }
  field.setSelectionRange(1, 1)
  expect(paste('plain').defaultPrevented).toBe(false)
  expect(view.container.querySelector('[role="status"]')).toBeNull()
  expect(paste('a\u200Bb\u202Ec').defaultPrevented).toBe(true)
  expect(field.value).toBe('uabcser')
  expect(field.selectionStart).toBe(4)
  expect(view.container.querySelector('[role="status"]')?.textContent).toContain(
    '2 hidden characters'
  )
  await click(button(view.container, t('chat.hiddenDismiss')))
  expect(view.container.querySelector('[role="status"]')).toBeNull()
})

it('puts dropped text cleaned at the drop point, leaves its own text alone and drops the notice on cancel', async () => {
  mockMoly({ setPromptEditing: vi.fn().mockResolvedValue(undefined) })
  Object.assign(document, { caretPositionFromPoint: vi.fn() })
  onTestFinished(() => void Reflect.deleteProperty(document, 'caretPositionFromPoint'))
  const view = render(
    createElement(QueueList, { sessionId: 's', prompts: [prompt('user')], canSteer: false })
  )
  await click(button(view.container, t('queue.edit')))
  const field = get(view.container, 'textarea')
  vi.mocked(document.caretPositionFromPoint).mockReturnValue({
    offsetNode: field,
    offset: 2
  } as unknown as CaretPosition)
  const drop = (text: string): Event => {
    const event = new Event('drop', { bubbles: true, cancelable: true })
    Object.defineProperty(event, 'dataTransfer', {
      value: { getData: (format: string) => (format === 'text/plain' ? text : '') }
    })
    act(() => field.dispatchEvent(event))
    return event
  }
  act(() => field.dispatchEvent(new Event('dragstart', { bubbles: true })))
  expect(drop('x\u200By').defaultPrevented).toBe(false)
  expect(field.value).toBe('user')
  expect(drop('x\u200By').defaultPrevented).toBe(true)
  expect(field.value).toBe('usxyer')
  expect(view.container.querySelector('[role="status"]')?.textContent).toContain(
    '1 hidden character'
  )
  await click(button(view.container, t('common.cancel')))
  await click(button(view.container, t('queue.edit')))
  expect(view.container.querySelector('[role="status"]')).toBeNull()
})
