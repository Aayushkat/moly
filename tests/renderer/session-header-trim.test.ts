import { stubScrollIntoView } from '../fixtures/dom'
// @vitest-environment jsdom
import { act, createElement } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { defaultState } from '../../src/main/store'
import { Board } from '../../src/renderer/src/components/Board'
import { SessionTitle } from '../../src/renderer/src/components/SessionTitle'
import { SessionHeader } from '../../src/renderer/src/components/SessionHeader'
import { SelfCheckSection } from '../../src/renderer/src/components/SelfCheckSection'
import { CommandPalette } from '../../src/renderer/src/components/CommandPalette'
import { TitleBar } from '../../src/renderer/src/components/TitleBar'
import { SettingsPanel } from '../../src/renderer/src/components/SettingsPanel'
import { useMoly } from '../../src/renderer/src/store'
import { resetTime } from '../../src/renderer/src/format'
import type {
  AppState,
  CliCheck,
  Project,
  SelfCheckResult,
  Session,
  SessionIdentityView,
  Task
} from '../../src/shared/types'
import { t } from '../../src/renderer/src/strings/t'
import { sessionOf, taskOf } from '../fixtures/session'
import { button, change, get, click, flush, mockMoly, render } from '../fixtures/dom'
import { NO_READ_ERRORS } from '../fixtures/cli-check'

vi.mock('../../src/renderer/src/components/settings/SpacePage', () => ({ SpacePage: () => null }))

const initial = useMoly.getState()
const identity: SessionIdentityView = {
  ai: { vendor: 'claude', accountId: 'a', label: 'Work account', email: 'work@example.com' },
  acpSessionId: null,
  stale: false
}
const check: CliCheck = {
  current: { claude: '2', codex: '2', grok: null },
  readErrors: NO_READ_ERRORS,
  verified: { claude: '1', codex: '1' },
  state: 'unverified',
  results: []
}
function setup(): { state: AppState; project: Project; task: Task; session: Session } {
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
  const task = taskOf('task', { projectId: 'p' })
  const session = sessionOf('s', {
    taskId: task.id,
    accountId: 'a',
    modelName: 'Current model',
    context: { used: 40, size: 100 }
  })
  state.projects = [project]
  state.tasks = [task]
  state.sessions = [session]
  useMoly.setState({ state, identities: { s: identity }, cliCheck: check })
  return { state, project, task, session }
}
beforeEach(() => {
  useMoly.setState(initial, true)
  mockMoly({
    checkAccounts: vi.fn(async () => {}),
    getAbout: vi.fn(async () => null)
  })
})
afterEach(() => {
  vi.useRealTimers()
})
it('shows the worktree as plain text without details or a diff request', () => {
  const props = setup()
  props.task.ticket = {
    provider: 'github',
    id: '#12',
    title: 'Ticket',
    url: 'https://example.com/12'
  }
  const { container } = render(createElement(SessionTitle, props))
  const title = [...container.querySelectorAll('span')].find(
    (span) => span.textContent === props.task.title
  )
  expect(title).toBeDefined()
  expect(title?.closest('button')).toBeNull()
  expect(title?.querySelector('svg')).toBeNull()
  for (const detail of [props.task.branch, props.task.baseRef, props.task.worktreePath, '#12'])
    expect(container.textContent).not.toContain(detail)
})
it('removes CLI checks from the title and runs them in Settings → About', async () => {
  const props = setup()
  const title = render(createElement(SessionTitle, props))
  expect(title.container.textContent).not.toContain(t('selfcheck.notVerified'))
  expect(title.container.textContent).not.toContain(t('selfcheck.run'))
  const runSelfCheck = vi.fn(async () => ({ ...check, state: 'verified' as const }))
  mockMoly({
    runSelfCheck,
    checkAccounts: vi.fn(async () => {}),
    getAbout: vi.fn(async () => null)
  })
  useMoly.setState({ settingsView: 'about' })
  const settings = render(createElement(SettingsPanel, { state: props.state }))
  await click(button(settings.container, t('selfcheck.run')))
  expect(runSelfCheck).toHaveBeenCalledOnce()
})
it('3, 8 and 10: the top row contains only the session and task, without an information menu', () => {
  const props = setup()
  const { container } = render(createElement(SessionTitle, props))
  expect(container.querySelectorAll('button')).toHaveLength(1)
  expect(container.textContent).toContain(props.task.title)
  expect(container.textContent).not.toContain('Stop session')
  for (const text of ['work-key', 'tools', 'Plugins', 'MCP', 'GitHub', 'Preview'])
    expect(container.textContent).not.toContain(text)
})
it.each([true, false])(
  '9 and 10: Preview is an icon before Smart compact (open: %s)',
  async (open) => {
    const props = setup()
    const previewState = {
      sessionId: 's',
      open,
      url: null,
      device: null,
      deviceClamped: false,
      partition: '',
      title: '',
      loading: false,
      error: null,
      driven: false,
      placement: 'panel' as const
    }
    const openPreview = vi.fn(async () => previewState)
    const closePreview = vi.fn(async () => {})
    mockMoly({ openPreview, closePreview })
    useMoly.setState({ previews: { s: previewState } })
    const { container } = render(createElement(SessionHeader, props))
    const preview = button(container, t('preview.title'))
    expect(preview.textContent).toBe('')
    expect(preview.querySelector('svg')).not.toBeNull()
    expect(preview.title).toBe(t('preview.title'))
    expect(preview.getAttribute('aria-pressed')).toBe(String(open))
    expect(preview.nextElementSibling?.contains(button(container, t('header.compact')))).toBe(true)
    await click(preview)
    expect(open ? closePreview : openPreview).toHaveBeenCalledWith('s')
  }
)
it('Preview remains available without context', () => {
  const props = setup()
  props.session.context = null
  const { container } = render(createElement(SessionHeader, props))
  expect(button(container, t('preview.title'))).toBeTruthy()
})
it('4 and 7: trims the second row while retaining context and compaction', () => {
  const props = setup()
  const { container } = render(createElement(SessionHeader, props))
  for (const text of [
    props.state.spaces[0].name,
    props.task.branch,
    'work-key',
    'tools',
    'Plugins',
    'MCP',
    'SSH',
    'Current model'
  ])
    expect(container.textContent).not.toContain(text)
  for (const text of [t('header.context'), t('header.compact')])
    expect(container.textContent).toContain(text)
})
it.each([
  [37, 82],
  [94, 12],
  [0, 0],
  [104, -2]
])(
  '5: account opens both usage windows and its indicator follows the 5-hour window (%s, %s)',
  async (five, week) => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-11-13T12:00:00Z'))
    const props = setup()
    const fiveReset = '2026-11-13T17:00:00Z',
      weekReset = '2026-11-18T17:00:00Z'
    useMoly.setState({
      limits: [
        {
          accountId: 'a',
          source: 'live-event',
          stale: false,
          fetchedAt: '',
          fiveHour: { usedPct: five, resetsAt: fiveReset },
          weekly: { usedPct: week, resetsAt: weekReset }
        }
      ]
    })
    const { container } = render(createElement(SessionHeader, props))
    const account = button(container, 'Work account work@example.com')
    expect(account.querySelector('[role=meter]')?.getAttribute('aria-valuenow')).toBe(
      String(Math.min(100, Math.max(0, five)))
    )
    await click(account)
    const popover = container.querySelector('[role=dialog]')
    expect(popover?.querySelectorAll('.detail-row')).toHaveLength(2)
    for (const text of [
      '5-hour',
      'weekly',
      `${Math.min(100, Math.max(0, five))}%`,
      `${Math.min(100, Math.max(0, week))}%`,
      resetTime(fiveReset),
      resetTime(weekReset)
    ])
      expect(popover?.textContent).toContain(text)
  }
)
it('missing usage still allows opening the account popover', async () => {
  const props = setup()
  const { container } = render(createElement(SessionHeader, props))
  const account = button(container, 'Work account work@example.com')
  expect(account.querySelector('[role=meter]')).toBeNull()
  expect(account.textContent).not.toContain(t('limits.unavailable'))
  expect(account.querySelector('.agent-logo')).not.toBeNull()
  await click(account)
  expect(container.querySelector('[role=dialog]')?.textContent).toContain(t('limits.unavailable'))
  expect(container.querySelector('[role=meter]')).toBeNull()
})
it.each(['board', 'session', 'settings', 'first-run'] as const)(
  '6: no New task button in the %s title bar',
  (screen) => {
    const { state, session } = setup()
    if (screen === 'session') useMoly.setState({ selectedSessionId: session.id })
    if (screen === 'settings') useMoly.setState({ settingsView: 'general' })
    if (screen === 'first-run') state.projects = []
    const { container } = render(createElement(TitleBar, { state }))
    expect(
      [...container.querySelectorAll('button')].some((button) =>
        button.textContent?.includes(t('board.newTask'))
      )
    ).toBe(false)
  }
)

it('Settings does not claim an unread CLI is verified, and allows rerunning a verified check', async () => {
  const runSelfCheck = vi.fn(async () => check)
  mockMoly({ runSelfCheck })
  const { container } = render(createElement(SelfCheckSection))
  expect(container.textContent).not.toContain('CLI verified')
  act(() => useMoly.setState({ cliCheck: { ...check, state: 'verified' } }))
  await click(button(container, t('selfcheck.run')))
  expect(runSelfCheck).toHaveBeenCalledOnce()
  act(() => useMoly.setState({ cliCheck: { ...check, state: 'running' } }))
  expect(button(container, t('selfcheck.run')).disabled).toBe(true)
})
it('Settings lists each failure under its agent, GitHub and Grok too, and checks skipped for one reason together', async () => {
  const failed = (id: string, agent: SelfCheckResult['agent']): SelfCheckResult => ({
    id,
    agent,
    state: 'failed',
    detail: `${agent} broke`
  })
  const results: SelfCheckResult[] = [
    failed('sign-in-prompt-github', 'github'),
    failed('moly-answers-grok', 'grok'),
    { ...failed('limit-event', 'claude'), state: 'skipped', detail: 'no login' },
    { ...failed('peer-refused', 'claude'), state: 'skipped', detail: 'no login' }
  ]
  useMoly.setState({ cliCheck: { ...check, results } })
  const { container } = render(createElement(SelfCheckSection))
  expect([...container.querySelectorAll('li')].map((item) => item.textContent)).toEqual([
    'GitHub · sign-in pagegithub broke',
    'Grok · moly commandgrok broke',
    'Claude Code · live limit events, Claude Code · blocking other sessions’ messagesno login'
  ])
  expect([...container.querySelectorAll('h2')].map((heading) => heading.textContent)).toEqual([
    t('selfcheck.failures'),
    t('selfcheck.skipped')
  ])
  const [failures, notChecked] = [...container.querySelectorAll('h2 svg')]
  expect(failures?.innerHTML).not.toBe(notChecked?.innerHTML)
})
it('Settings gives the reason for skipped checks even when nothing failed', async () => {
  const results: SelfCheckResult[] = [
    { id: 'limit-event', agent: 'claude', state: 'skipped', detail: 'no login' }
  ]
  useMoly.setState({ cliCheck: { ...check, state: 'verified', results } })
  const { container } = render(createElement(SelfCheckSection))
  expect(container.querySelector('[role=dialog]')?.textContent).toContain('no login')
  expect(container.textContent).not.toContain(t('selfcheck.failures'))
})
it('Settings opens the list when results arrive and when the update card asks again', async () => {
  useMoly.setState({ cliCheck: null, settingsFocus: null })
  const { container } = render(createElement(SelfCheckSection))
  const results: SelfCheckResult[] = [
    { id: 'limit-event', agent: 'claude', state: 'failed', detail: 'no event' }
  ]
  act(() => useMoly.setState({ cliCheck: { ...check, results } }))
  expect(container.querySelector('[role=dialog]')).not.toBeNull()
  await click(button(container, t('selfcheck.notVerified')))
  expect(container.querySelector('[role=dialog]')).toBeNull()
  act(() => useMoly.setState({ cliCheck: structuredClone({ ...check, results }) }))
  expect(container.querySelector('[role=dialog]')).toBeNull()
  act(() => useMoly.setState({ settingsFocus: 'self-check' }))
  expect(container.querySelector('[role=dialog]')).not.toBeNull()
  expect(useMoly.getState().settingsFocus).toBeNull()
})
it('the command palette still opens New task', async () => {
  const { state } = setup()
  stubScrollIntoView()
  const { container } = render(createElement(CommandPalette, { state }))
  await change(get(container, 'input'), '>')
  await click(button(container, t('palette.newTask')))
  expect(useMoly.getState().newTask).toEqual({ projectId: null })
})

it('5 and 7: account usage retains account switching inside the popover', async () => {
  const props = setup()
  props.state.spaces[0].identity.claudeAccountIds = ['a', 'b']
  props.state.aiAccounts = [
    {
      id: 'b',
      vendor: 'claude',
      label: 'Alternate',
      configDir: '/fake/b',
      email: null,
      createdAt: ''
    }
  ]
  useMoly.setState({ state: props.state })
  const switchAccount = vi.fn(async () => ({ sessionId: 's', mode: 'load' as const }))
  mockMoly({ switchAccount })
  const { container } = render(createElement(SessionHeader, props))
  await click(button(container, 'Work account work@example.com'))
  const alternate = [...container.querySelectorAll<HTMLButtonElement>('[role=dialog] button')].find(
    (item) => item.textContent?.includes('Alternate')
  )
  if (!alternate) throw new Error('Missing alternate account')
  await click(alternate)
  expect(switchAccount).toHaveBeenCalledWith('s', 'b', false)
})
it('the pill follows the 5-hour window only and missing windows stay explicit', async () => {
  const props = setup()
  useMoly.setState({
    limits: [
      {
        accountId: 'a',
        source: 'live-event',
        stale: true,
        fetchedAt: '2026-11-13T10:00:00Z',
        fiveHour: null,
        weekly: { usedPct: 67, resetsAt: null }
      }
    ]
  })
  const { container } = render(createElement(SessionHeader, props))
  expect(container.querySelector('[role=meter]')).toBeNull()
  await click(button(container, 'Work account work@example.com'))
  const popover = container.querySelector('[role=dialog]')
  expect(popover?.textContent).toContain('67%')
  expect(popover?.textContent).toContain(t('limits.unavailable'))
  expect(popover?.textContent).toContain('as of')
})

it('shows only the short account name in the pill and the email in the menu', async () => {
  const props = setup()
  const { container } = render(createElement(SessionHeader, props))
  const account = button(container, 'Work account work@example.com')
  expect(account.textContent).toBe('Work account')
  expect(account.querySelector('.text-fg-2')).toBeNull()
  await click(account)
  expect(container.querySelector('[role=dialog]')?.textContent).toContain('work@example.com')
})

it('shows the session name and logo in running board rows', async () => {
  const { state, session } = setup()
  session.status = 'running'
  session.name = 'Review login'
  const { container } = render(createElement(Board, { state }))
  await flush()
  const rows = [...container.querySelectorAll('li')].filter((row) =>
    row.querySelector('[aria-label="' + t('board.openSession', { agent: 'Claude' }) + '"]')
  )
  expect(rows.length).toBeGreaterThan(0)
  for (const row of rows) {
    expect(row.textContent).toContain('Review login')
    expect(row.querySelector('.agent-logo')).not.toBeNull()
  }
})

it('names the worktree and shows the logo in a stopped Needs you row', async () => {
  const { state, session, task } = setup()
  session.status = 'error'
  session.name = 'Review login'
  const { container } = render(createElement(Board, { state }))
  await flush()
  const row = button(container, t('needsYou.seeWhatWentWrong')).closest('li')
  expect(row?.querySelector('b')?.textContent).toBe(task.title)
  expect(row?.querySelector('.agent-logo')).not.toBeNull()
})
