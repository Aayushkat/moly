// @vitest-environment jsdom
import { previousSessions } from '../../src/shared/sessions'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, expect, it, vi } from 'vitest'
import {
  button,
  click,
  mockMoly,
  render,
  stubResizeObserver,
  stubScrollIntoView
} from '../fixtures/dom'
import { t } from '../../src/renderer/src/strings/t'
import { defaultState } from '../../src/main/store'
import { QueueList } from '../../src/renderer/src/components/QueueList'
import { Sidebar } from '../../src/renderer/src/components/Sidebar'
import { useMoly } from '../../src/renderer/src/store'
import { SessionHeader } from '../../src/renderer/src/components/SessionHeader'
import { HandoverCard } from '../../src/renderer/src/components/HandoverCard'
import { sessionOf, taskOf } from '../fixtures/session'

afterEach(() => vi.unstubAllGlobals())

it('folds archived sessions at the bottom of their task', () => {
  mockMoly({})
  const state = defaultState()
  state.projects.push({
    id: 'project',
    spaceId: state.spaces[0].id,
    name: 'Repo',
    slug: 'repo',
    repoPath: '/repo',
    secrets: [],
    overrides: {}
  })
  state.tasks.push(taskOf('task'))
  state.sessions = [
    sessionOf('old', { taskId: 'task', supersededBy: 'new' }),
    sessionOf('new', { taskId: 'task' })
  ]
  stubResizeObserver()
  stubScrollIntoView()
  useMoly.setState({ state, emptySpaceId: state.spaces[0].id })
  const html = render(createElement(Sidebar, { state })).container.innerHTML
  expect(html).toContain('aria-expanded="false"')
  expect(html).toContain('Archived sessions')
  expect(html.match(/aria-label="Open Claude"/g)).toHaveLength(1)
})
it('emphasizes smart compact at 80% and hides compact in history', () => {
  const session = sessionOf('s', { context: { used: 80, size: 100 } })
  const props = { session, sessions: [session], task: taskOf('task'), project: null }
  const html = renderToStaticMarkup(createElement(SessionHeader, props))
  expect(html).toContain('btn-primary')
  expect(html).toContain('Smart compact')
  expect(html).toContain('Other ways to compact')
  const history = renderToStaticMarkup(
    createElement(SessionHeader, { ...props, session: { ...session, supersededBy: 'new' } })
  )
  expect(history).not.toContain('Smart compact')
})
it('offers View, Edit and Copy path on the handover card; history omits Edit', () => {
  const html = renderToStaticMarkup(
    createElement(HandoverCard, { file: '/handoffs/s-1.md', readOnly: false })
  )
  for (const label of ['View', 'Edit', 'Copy path']) expect(html).toContain(`>${label}</button>`)
  const history = renderToStaticMarkup(
    createElement(HandoverCard, { file: '/handoffs/s-1.md', readOnly: true })
  )
  expect(history).not.toContain('>Edit</button>')
})

it('lists all predecessors newest first without including unrelated sessions', () => {
  const sessions = [
    sessionOf('oldest', { supersededBy: 'older' }),
    sessionOf('new'),
    sessionOf('unrelated'),
    sessionOf('older', { supersededBy: 'new' })
  ]
  expect(previousSessions(sessions, 'new').map((session) => session.id)).toEqual([
    'older',
    'oldest'
  ])
})

it('shows a queued compact as one short deletable line', () => {
  const html = renderToStaticMarkup(
    createElement(QueueList, {
      sessionId: 's',
      canSteer: true,
      prompts: [
        {
          id: 'p',
          sessionId: 's',
          origin: 'compact',
          text: 'raw handover instructions',
          status: 'queued',
          startsTurn: true,
          images: [],
          fromSessionId: null,
          createdAt: ''
        }
      ]
    })
  )
  expect(html).toContain('Smart compact')
  expect(html).toContain('aria-label="Delete queued prompt"')
  expect(html).not.toContain('raw handover instructions')
  expect(html).not.toContain('Resume after interruption')
})

it('offers smart compact, fresh-session handover and native compact as separate actions', async () => {
  const compact = vi.fn().mockResolvedValue({ mode: 'native' })
  mockMoly({ compact })
  const session = sessionOf('s', { context: { used: 80, size: 100 } })
  const view = render(createElement(SessionHeader, { session, project: null }))
  await click(button(view.container, t('compact.more')))
  await click(
    button(view.container, t('compact.fresh') + t('compact.freshHint', { agent: 'Claude' }))
  )
  expect(compact).toHaveBeenLastCalledWith('s', { mode: 'fresh' })
  await click(button(view.container, t('compact.more')))
  await click(
    button(view.container, t('compact.native') + t('compact.nativeHint', { agent: 'Claude' }))
  )
  expect(compact).toHaveBeenLastCalledWith('s', { mode: 'native' })
  await click(button(view.container, t('header.compact')))
  expect(compact).toHaveBeenLastCalledWith('s', { mode: 'smart' })
  view.unmount()
})

it('keeps a smart-compacted session out of Archived sessions', () => {
  const state = defaultState()
  state.tasks = [taskOf('task')]
  state.sessions = [sessionOf('s', { taskId: 'task', handoverFile: '/handoffs/s.md' })]
  expect(previousSessions(state.sessions, 's')).toEqual([])
  expect(renderToStaticMarkup(createElement(Sidebar, { state }))).not.toContain('Archived sessions')
})

it.each([
  ['smart', 'header.compact'],
  ['fresh', 'compact.fresh'],
  ['native', 'compact.native']
] as const)('labels queued %s by kind independently of its text', (kind, label) => {
  const html = renderToStaticMarkup(
    createElement(QueueList, {
      sessionId: 's',
      canSteer: false,
      prompts: [
        {
          id: 'p',
          sessionId: 's',
          origin: 'compact',
          kind,
          text: 'unrelated text',
          status: 'queued',
          startsTurn: true,
          images: [],
          fromSessionId: null,
          createdAt: ''
        }
      ]
    })
  )
  expect(new DOMParser().parseFromString(html, 'text/html').body.textContent).toContain(t(label))
  expect(html).not.toContain('unrelated text')
})
