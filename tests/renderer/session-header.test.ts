// @vitest-environment jsdom
import { act, createElement } from 'react'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { defaultState } from '../../src/main/store'
import { SessionHeader } from '../../src/renderer/src/components/SessionHeader'
import { ORCHESTRATOR_PANEL_ID } from '../../src/renderer/src/components/OrchestratorPanel'
import { showOrchestratorView, useMoly } from '../../src/renderer/src/store'
import { setLanguage, t } from '../../src/renderer/src/strings/t'
import type { SessionIdentityView } from '../../src/shared/types'
import { sessionOf } from '../fixtures/session'
import { button, click, render } from '../fixtures/dom'

const initial = useMoly.getState()
beforeEach(() => {
  useMoly.setState(initial, true)
})
afterEach(() => setLanguage('en'))

function identityView(patch: Partial<SessionIdentityView> = {}): SessionIdentityView {
  return {
    ai: { vendor: 'claude', accountId: null, label: 'Default login', email: null },
    acpSessionId: null,
    stale: false,
    ...patch
  }
}

// The value an identity item shows next to its label.
function itemValue(container: HTMLElement, label: string): string | null | undefined {
  const name = [...container.querySelectorAll('span')].find(
    (span) => span.textContent === label && span.nextElementSibling !== null
  )
  return name?.nextElementSibling?.textContent
}

it('keeps pause and compaction while hiding model, branch and commit details', () => {
  const state = defaultState()
  const project = {
    id: 'p',
    spaceId: state.spaces[0].id,
    name: 'Repo',
    slug: 'repo',
    repoPath: '/repo',
    secrets: [],
    overrides: {}
  }
  state.projects.push(project)
  const session = sessionOf('s', {
    pausedUntil: '2026-11-12T14:00:00Z',
    context: { used: 80, size: 100 },
    modelName: 'Long model name'
  })
  useMoly.setState({
    state,
    accountHealth: {
      github: { state: 'signed-out', kind: 'github', id: 'github', detail: null, checkedAt: '' }
    },
    identities: {
      s: identityView()
    }
  })
  const { container } = render(
    createElement(SessionHeader, {
      session,
      project
    })
  )
  expect(container.textContent).not.toContain('Long model name')
  expect(container.textContent).not.toContain('test-branch')
  expect(container.textContent).toContain('Paused')
  expect(itemValue(container, 'Commit')).toBeUndefined()
  expect(itemValue(container, 'GitHub')).toBeUndefined()
  expect(button(container, 'Smart compact').disabled).toBe(false)
})

it('leaves only the identity row beneath the title bar', () => {
  const { container } = render(
    createElement(SessionHeader, {
      session: sessionOf('s'),
      project: null
    })
  )
  expect(container.querySelector('header')).toBeNull()
  expect(container.textContent).not.toContain('Worktree details')
  expect(container.textContent).toContain('Context')
})

it('updates a running session account name immediately and keeps its email', () => {
  const state = defaultState()
  state.aiAccounts = [
    {
      id: 'a1',
      vendor: 'claude',
      label: 'Claude 1',
      email: 'a@x.test',
      configDir: '/fake',
      createdAt: ''
    }
  ]
  useMoly.setState({
    state,
    identities: {
      s: identityView({
        ai: { vendor: 'claude', accountId: 'a1', label: 'Old name', email: 'a@x.test' }
      })
    }
  })
  const { container } = render(
    createElement(SessionHeader, { session: sessionOf('s', { accountId: 'a1' }), project: null })
  )
  expect(button(container, 'Claude 1 a@x.test')).toBeDefined()
  const next = structuredClone(state)
  next.aiAccounts[0].label = 'Work'
  act(() => useMoly.setState({ state: next }))
  expect(button(container, 'Work a@x.test')).toBeDefined()
  expect(container.textContent).not.toContain('Old name')
})

it('shows the running default login instead of the stored session account', () => {
  const state = defaultState()
  state.aiAccounts = [
    {
      id: 'a1',
      vendor: 'claude',
      label: 'Stored account',
      email: null,
      configDir: '/fake',
      createdAt: ''
    }
  ]
  useMoly.setState({ state, identities: { s: identityView() } })
  const { container } = render(
    createElement(SessionHeader, { session: sessionOf('s', { accountId: 'a1' }), project: null })
  )
  expect(button(container, 'Default login')).toBeDefined()
  expect(container.textContent).not.toContain('Stored account')
})

it('words the default login in the app language, not the one the chat started in', () => {
  useMoly.setState({ state: defaultState(), identities: { s: identityView() } })
  const header = createElement(SessionHeader, { session: sessionOf('s'), project: null })
  const { container, rerender } = render(header)
  expect(button(container, 'Default login')).toBeDefined()
  setLanguage('ru')
  rerender(createElement(SessionHeader, { session: sessionOf('s'), project: null }))
  expect(button(container, 'Вход по умолчанию')).toBeDefined()
  expect(container.textContent).not.toContain('Default login')
})

it('has no Tasks toggle outside the orchestrator chat', () => {
  const { container } = render(
    createElement(SessionHeader, { session: sessionOf('s'), project: null })
  )
  const labels = [...container.querySelectorAll('button')].map((b) => b.getAttribute('aria-label'))
  expect(labels).not.toContain(t('orchestrator.summary.show'))
  expect(labels).not.toContain(t('orchestrator.summary.hide'))
})

it('offers the Tasks toggle in place of the Skill flow toggle in the orchestrator chat', () => {
  const session = sessionOf('s', { work: { chain: 'task', items: [], unchecked: [] } })
  const chat = render(createElement(SessionHeader, { session, project: null }))
  expect(button(chat.container, t('work.panel.tab'))).toBeDefined()
  const orchestrator = render(
    createElement(SessionHeader, { session, project: null, orchestratorProjectId: 'p' })
  )
  const labels = [...orchestrator.container.querySelectorAll('button')].map((b) =>
    b.getAttribute('aria-label')
  )
  expect(labels).not.toContain(t('work.panel.tab'))
  expect(labels).toContain(t('orchestrator.summary.hide'))
})

it('reopens the orchestrator Tasks panel on the view it was closed on', async () => {
  const { container } = render(
    createElement(SessionHeader, {
      session: sessionOf('s'),
      project: null,
      orchestratorProjectId: 'p'
    })
  )
  const open = button(container, t('orchestrator.summary.hide'))
  expect(open.getAttribute('aria-expanded')).toBe('true')
  expect(open.getAttribute('aria-controls')).toBe(ORCHESTRATOR_PANEL_ID)

  act(() => showOrchestratorView('p', 'settings'))
  await click(button(container, t('orchestrator.summary.hide')))
  const closed = button(container, t('orchestrator.summary.show'))
  expect(closed.getAttribute('aria-expanded')).toBe('false')
  expect(useMoly.getState().orchestratorPanels.p).toMatchObject({ open: false, view: 'settings' })

  await click(closed)
  expect(useMoly.getState().orchestratorPanels.p).toMatchObject({ open: true, view: 'settings' })
  expect(button(container, t('orchestrator.summary.hide')).getAttribute('aria-expanded')).toBe(
    'true'
  )
})

it('says the session waits for a sign-in with an icon and text while its prompt is held', () => {
  const { container, rerender } = render(
    createElement(SessionHeader, {
      session: sessionOf('s', { signInWait: { accountId: null } }),
      project: null
    })
  )
  const status = container.querySelector('[role="status"]')
  expect(status?.textContent).toBe(t('header.signInWait'))
  expect(status?.querySelector('svg')).not.toBeNull()
  rerender(createElement(SessionHeader, { session: sessionOf('s'), project: null }))
  expect(container.textContent).not.toContain(t('header.signInWait'))
})
