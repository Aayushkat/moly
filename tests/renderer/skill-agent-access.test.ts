// @vitest-environment jsdom
import { act, createElement } from 'react'
import { beforeEach, expect, it, vi } from 'vitest'
import { AgentAccessView } from '../../src/renderer/src/components/skills/AgentAccessView'
import { SkillRequestCard, SkillRequests } from '../../src/renderer/src/components/SkillRequestCard'
import { SkillsScreen } from '../../src/renderer/src/components/skills/SkillsScreen'
import { ChatView } from '../../src/renderer/src/components/ChatView'
import { useMoly } from '../../src/renderer/src/store'
import { defaultState } from '../../src/main/store'
import {
  button,
  click,
  flush,
  mockMoly,
  render,
  stubResizeObserver,
  clickSkillsSidebar
} from '../fixtures/dom'
import { sessionOf, taskOf } from '../fixtures/session'
import type { MolyEvent, SkillRequest } from '../../src/shared/types'

const request: SkillRequest = {
  id: 'request',
  sessionId: 'session',
  name: 'playwright-e2e',
  description: 'Write tests',
  source: 'https://example.test/skills / skills/playwright-e2e',
  targetId: 'space:own:claude',
  targetLabel: 'Acme Corp · Claude',
  markdown: '# Instructions\nRead before allowing.'
}
beforeEach(() => {
  useMoly.setState({ state: defaultState(), skillsPage: 'library' })
  mockMoly({})
})
it('shows Agent access in the sidebar and the prototype’s three choices and tool rows', async () => {
  const { container } = render(createElement(SkillsScreen))
  await flush()
  await clickSkillsSidebar(container, 'Agent access')
  expect(container.querySelector('section h2')?.textContent).toContain('Agent access')
  expect(container.querySelector('input:checked')?.parentElement?.textContent).toContain('Ask me')
  for (const text of [
    'Off',
    'Look only',
    'Ask me',
    'list_skills',
    'skill_status',
    'request_skill',
    'Tools agents get'
  ])
    expect(container.textContent).toContain(text)
})
it('persists access changes and reports failed saves without changing the selected mode', async () => {
  const updateSettings = vi.fn(async (patch) => ({
    ...defaultState(),
    settings: { ...defaultState().settings, ...patch }
  }))
  mockMoly({ updateSettings })
  const { container } = render(createElement(AgentAccessView))
  await click(container.querySelectorAll<HTMLInputElement>('input[type="radio"]')[1])
  expect(updateSettings).toHaveBeenCalledWith({ skillAgentAccess: 'read' })
  expect(container.querySelector('input:checked')?.parentElement?.textContent).toContain(
    'Look only'
  )
  updateSettings.mockRejectedValueOnce(new Error('Save failed'))
  await click(container.querySelectorAll<HTMLInputElement>('input[type="radio"]')[0])
  expect(container.querySelector('[role="alert"]')?.textContent).toContain('Save failed')
  expect(container.querySelector('input:checked')?.parentElement?.textContent).toContain(
    'Look only'
  )
})
it('provides three native radios in one named group and saves the chosen mode', async () => {
  const updateSettings = vi.fn(async (patch) => ({
    ...defaultState(),
    settings: { ...defaultState().settings, ...patch }
  }))
  mockMoly({ updateSettings })
  const { container } = render(createElement(AgentAccessView))
  const choices = container.querySelectorAll<HTMLInputElement>('input[type="radio"]')
  expect(choices).toHaveLength(3)
  expect(container.querySelector('[role="radiogroup"]')?.getAttribute('aria-label')).toBe(
    'Agent access'
  )
  expect([...choices].every((choice) => choice.name === 'skill-agent-access')).toBe(true)
  await click(choices[1])
  expect(updateSettings).toHaveBeenCalledWith({ skillAgentAccess: 'read' })
  expect(choices[1].checked).toBe(true)
})
it.each([true, false])(
  'shows skill, source, target and read-only SKILL.md, then sends the decision %s',
  async (allow) => {
    const resolveSkillRequest = vi.fn(async () => {})
    mockMoly({ resolveSkillRequest })
    const { container } = render(createElement(SkillRequestCard, { request, agent: 'Claude' }))
    for (const value of [request.name, request.description, request.source, request.targetLabel])
      expect(container.textContent).toContain(value)
    expect(container.textContent).not.toContain('Read before allowing.')
    await click(button(container, 'Read SKILL.md'))
    expect(container.textContent).toContain('Read before allowing.')
    expect(container.querySelector('textarea,input,[contenteditable="true"]')).toBeNull()
    await click(button(container, allow ? 'Allow' : 'Deny'))
    expect(resolveSkillRequest).toHaveBeenCalledWith('request', allow)
  }
)
it('restores pending cards, filters by session, and follows resolution events without stale reads', async () => {
  let listener: (event: MolyEvent) => void = () => {}
  const restored = Promise.withResolvers<SkillRequest[]>()
  mockMoly({
    readSkillRequests: () => restored.promise,
    onEvent: (callback: (event: MolyEvent) => void) => {
      listener = callback
      return () => {}
    }
  })
  const { container } = render(
    createElement(SkillRequests, { sessionId: 'session', agent: 'Claude' })
  )
  await act(async () =>
    listener({
      type: 'skill-requests',
      requests: [request, { ...request, id: 'other', sessionId: 'other' }]
    })
  )
  expect(container.querySelectorAll('[role="group"]')).toHaveLength(1)
  await act(async () => listener({ type: 'skill-requests', requests: [] }))
  await act(async () => restored.resolve([request]))
  expect(container.textContent).toBe('')
})
it('shows the session outcome after a card is resolved', async () => {
  let listener: (event: MolyEvent) => void = () => {}
  mockMoly({
    readSkillRequests: async () => [],
    onEvent: (callback: (event: MolyEvent) => void) => {
      listener = callback
      return () => {}
    }
  })
  const { container } = render(
    createElement(SkillRequests, { sessionId: 'session', agent: 'Claude' })
  )
  await flush()
  await act(async () =>
    listener({
      type: 'skill-request-result',
      sessionId: 'other',
      id: 'other',
      status: 'denied',
      name: request.name,
      targetLabel: request.targetLabel
    })
  )
  expect(container.textContent).toBe('')
  await act(async () =>
    listener({
      type: 'skill-request-result',
      sessionId: 'session',
      id: 'request',
      status: 'allowed',
      name: request.name,
      targetLabel: request.targetLabel
    })
  )
  expect(container.querySelector('[role="status"]')?.textContent).toContain('next session')
  expect(container.querySelector('[role="status"] b')?.textContent).toBe(request.name)
  expect(container.querySelector('[role="status"]')?.textContent).toContain(request.targetLabel)
  await act(async () =>
    listener({
      type: 'skill-request-result',
      sessionId: 'session',
      id: 'failed',
      status: 'failed',
      name: request.name,
      targetLabel: null
    })
  )
  expect(container.querySelector('[role="alert"]')?.textContent).toContain('could not be completed')
})
it('renders pending skill requests in their own session chat', async () => {
  stubResizeObserver()
  const state = defaultState()
  state.tasks = [taskOf('task')]
  state.sessions = [sessionOf('session', { taskId: 'task' })]
  useMoly.setState({ state })
  mockMoly({ readSkillRequests: async () => [request] })
  const { container } = render(createElement(ChatView, { state, sessionId: 'session' }))
  await flush()
  expect(container.textContent).toContain('Claude wants to add a skill')
  expect(button(container, 'Allow')).toBeDefined()
  vi.unstubAllGlobals()
})
