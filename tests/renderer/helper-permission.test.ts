// @vitest-environment jsdom
import { createElement } from 'react'
import { expect, it, vi } from 'vitest'
import { createSpace } from '../../src/main/spaces'
import { defaultState } from '../../src/main/store'
import { PermissionCard } from '../../src/renderer/src/components/PermissionCard'
import type { PermissionRequest } from '../../src/shared/types'
import { t } from '../../src/renderer/src/strings/t'
import { ChatView } from '../../src/renderer/src/components/ChatView'
import { apply } from '../../src/renderer/src/store'
import { sessionOf, taskOf } from '../fixtures/session'
import { button, mockMoly, render } from '../fixtures/dom'

it('shows child permission actions with its role and no composer hint', () => {
  const request: PermissionRequest = {
    type: 'permission-request',
    askedAt: '2026-01-01T00:00:00.000Z',
    toolKind: null,
    sessionId: 'child',
    acpSessionId: 'acp',
    requestId: 'request',
    title: 'pwd',
    toolCall: { toolCallId: 'tool', kind: 'execute', title: 'pwd' },
    options: [
      { optionId: 'allow', name: 'Allow', kind: 'allow_once' },
      { optionId: 'always', name: 'Always allow', kind: 'allow_always' }
    ]
  }
  const { container } = render(
    createElement(PermissionCard, {
      request,
      agent: 'Reviewer',
      kind: 'claude',
      space: null,
      policy: 'ask',
      shortcuts: false
    })
  )
  expect(container.textContent).toContain('Reviewer wants to run a command')
  expect(container.textContent).toContain('pwd')
  expect(container.textContent).toContain('This space is set to Ask for approval')
  const always = button(container, 'Always allow pwd in this project')
  expect(always.title).toBe('Always allow pwd in this project')
  expect(always.textContent).toContain('Always allow in this project')
  expect(container.textContent).not.toContain('or type to tell')
})

it.each([undefined, 'approve-for-me', 'accept-edits'] as const)(
  'names the running mode only when it differs: %s',
  (running) => {
    const { container } = render(
      createElement(PermissionCard, {
        request: {
          type: 'permission-request',
          askedAt: '2026-01-01T00:00:00.000Z',
          sessionId: 's',
          acpSessionId: 'a',
          requestId: 'r',
          title: 'Edit',
          toolKind: null,
          toolCall: { toolCallId: 't' },
          options: [
            { optionId: 'allow', name: 'Allow', kind: 'allow_once' },
            { optionId: 'reject', name: 'Reject', kind: 'reject_once' }
          ]
        },
        agent: 'Reviewer',
        kind: 'claude',
        policy: 'approve-for-me',
        running,
        space: createSpace(defaultState(), 'Lab'),
        shortcuts: false
      })
    )
    const spaceMode = t('permission.spaceMode', { space: 'Lab', mode: 'Approve for me' })
    const runs = t('permission.spaceModeRunning', { running: 'Accept edits' })
    expect(container.textContent).toContain(
      running === 'accept-edits'
        ? `${spaceMode}·${runs}·${t('permission.change')}`
        : `${spaceMode}·${t('permission.change')}`
    )
  }
)

it('shows the path an edit request targets, as the author decides on it', () => {
  const { container } = render(
    createElement(PermissionCard, {
      request: {
        type: 'permission-request',
        askedAt: '2026-01-01T00:00:00.000Z',
        sessionId: 's',
        acpSessionId: 'a',
        requestId: 'r',
        title: 'Edit file',
        toolKind: 'edit',
        toolCall: { toolCallId: 't', kind: 'edit', locations: [{ path: '/outside/a.txt' }] },
        options: [{ optionId: 'allow-once', name: 'Allow', kind: 'allow_once' }]
      },
      agent: 'Grok',
      kind: 'grok',
      space: null,
      policy: 'accept-edits',
      shortcuts: false
    })
  )
  expect(container.textContent).toContain('/outside/a.txt')
})

it("names the helper's agent on its permission card", () => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe = vi.fn()
      unobserve = vi.fn()
      disconnect = vi.fn()
    }
  )
  mockMoly({ getOptions: async () => [], getSessionIdentity: async () => null })
  const parent = sessionOf('parent', { taskId: 'task', name: 'Lead', status: 'running' })
  const child = sessionOf('child', {
    taskId: 'task',
    name: 'Moly App Icon Prototypes',
    agent: 'grok',
    status: 'running',
    spawnedBySessionId: 'parent'
  })
  const state = { ...defaultState(), tasks: [taskOf('task')], sessions: [parent, child] }
  apply({ type: 'state', state })
  apply({
    type: 'permission-request',
    askedAt: '2026-01-01T00:00:00.000Z',
    toolKind: 'execute',
    sessionId: 'child',
    acpSessionId: 'acp',
    requestId: 'request',
    title: 'ls',
    toolCall: { toolCallId: 'tool', kind: 'execute', title: 'ls' },
    options: [{ optionId: 'allow', name: 'Allow', kind: 'allow_once' }]
  })
  const { container } = render(createElement(ChatView, { state, sessionId: 'parent' }))
  expect(container.textContent).toContain('Moly App Icon Prototypes (Grok) wants to run a command')
})

it('names the script on its permission card and the whole tool on always allow', () => {
  const { container } = render(
    createElement(PermissionCard, {
      request: {
        type: 'permission-request',
        askedAt: '2026-01-01T00:00:00.000Z',
        sessionId: 's',
        acpSessionId: 'a',
        requestId: 'r',
        toolKind: 'execute',
        title: 'Update open tickets',
        toolCall: {
          toolCallId: 't',
          title: 'mcp__molylab__moly_run',
          kind: 'execute',
          rawInput: { description: 'Update open tickets', code: 'return 1' }
        },
        options: [{ optionId: 'always', name: 'Always allow', kind: 'allow_always' }]
      },
      agent: 'Agent',
      kind: 'claude',
      space: null,
      policy: 'ask',
      shortcuts: false
    })
  )
  expect(container.textContent).toContain('Update open tickets')
  expect(container.textContent).not.toContain('return 1')
  expect(button(container, 'Always allow moly_run in this project')).toBeTruthy()
})
