// @vitest-environment jsdom
import { createElement } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { defaultState } from '../../src/main/store'
import { OrchestratorTasks } from '../../src/renderer/src/components/OrchestratorTasks'
import {
  newOrchestrator,
  type OrchestratorGoal,
  type OrchestratorState,
  type OrchestratorTask
} from '../../src/shared/orchestrator/state'
import { button, click, flush, mockMoly, render } from '../fixtures/dom'
import * as store from '../../src/renderer/src/store'
import * as hooks from '../../src/renderer/src/hooks'
import { TASK_PLAN } from '../fixtures/orchestrator'

afterEach(() => vi.restoreAllMocks())

const LINE = 'Настройки больше не забывают выбранную тему'
const TICKET_TITLE = 'Settings forget the chosen theme'

const goal = (patch: Partial<OrchestratorGoal> = {}): OrchestratorGoal => ({
  id: 'g',
  text: TICKET_TITLE,
  source: {
    kind: 'ticket',
    ticket: { provider: 'linear', id: 'ENG-601', title: TICKET_TITLE, url: 'https://x/601' }
  },
  urgent: true,
  addedAt: '2026-11-18T09:00:00.000Z',
  plan: { state: 'planned' },
  plainSummary: { line: LINE, details: 'It opens them read-only instead.' },
  ...patch
})

const task = (id: string, patch: Partial<OrchestratorTask> = {}): OrchestratorTask => ({
  id,
  goalId: 'g',
  title: `Task ${id}`,
  dependsOn: [],
  molyTaskId: null,
  step: 'building',
  status: 'running',
  waitsUntil: null,
  ...TASK_PLAN,
  ...patch
})

function panel(
  orchestrator: OrchestratorState,
  onTalk = (): void => {},
  onToggleTask: (taskId: string) => void = () => {}
): HTMLElement {
  return render(
    createElement(OrchestratorTasks, {
      state: defaultState(),
      orchestrator,
      shown: null,
      openTaskId: null,
      onToggleTask,
      onTalk,
      onSettings: () => {}
    })
  ).container
}

function board(goals: OrchestratorGoal[], tasks: OrchestratorTask[]): OrchestratorState {
  return { ...newOrchestrator('p', []), goals, tasks }
}

beforeEach(() => {
  mockMoly({ readWorkChecks: async () => ({}), workDestination: async () => null })
})

it('shows a goal by its sentence, with its key, urgency, bars and where it is now in English', async () => {
  const container = panel(
    board(
      [goal()],
      [task('a', { step: 'merged', status: 'idle' }), task('b'), task('c', { status: 'queued' })]
    )
  )
  await flush()
  const row = container.querySelector(`li[aria-label="${LINE}"]`)
  expect(row?.textContent).toContain('ENG-601')
  expect(row?.textContent).toContain('1 of 3 · 1 building')
  expect(row?.querySelector('[role="img"][aria-label="Urgent"]')).not.toBeNull()
  expect([...(row?.querySelectorAll('i') ?? [])].map((bar) => bar.dataset.bar)).toEqual([
    'done',
    'running',
    'pending'
  ])
  expect(row?.querySelector('li[aria-label="Task b"]')).not.toBeNull()
  expect(container.textContent).not.toContain(TICKET_TITLE)
})

it('has no urgent dot on a goal that is not urgent', async () => {
  const container = panel(board([goal({ urgent: false })], [task('b')]))
  await flush()
  expect(container.querySelector('[aria-label="Urgent"]')).toBeNull()
})

it('gives a goal with tasks in Needs you and Working a row in each, with the same progress', async () => {
  const container = panel(
    board([goal()], [task('b'), task('accept', { step: 'ready', status: 'idle' })])
  )
  await flush()
  const rows = ['Needs you', 'Working'].map((section) =>
    container.querySelector(`ul[aria-label="${section}"] > li[aria-label="${LINE}"]`)
  )
  expect(rows.map((row) => row?.querySelectorAll('i').length)).toEqual([2, 2])
})

it('keeps the ask buttons on a task in Needs you under its goal', async () => {
  const onTalk = vi.fn()
  const orchestrator = board([goal()], [task('asks', { status: 'needs-you' })])
  orchestrator.questions.push({
    id: 'q',
    taskId: 'asks',
    text: 'Keep the old file?',
    options: ['Yes'],
    suggested: 'Yes',
    askedAt: '2026-11-18T09:00:00.000Z',
    answer: null
  })
  const container = panel(orchestrator, onTalk)
  await flush()
  const needsYou = container.querySelector('ul[aria-label="Needs you"]')
  expect(needsYou?.querySelector(`li[aria-label="${LINE}"]`)).not.toBeNull()
  await click(button(container, 'Answer'))
  expect(onTalk).toHaveBeenCalledOnce()
})

it.each([
  { step: 'building', status: 'running', section: 'Working', progress: '0 of 1 · 1 building' },
  { step: 'ready', status: 'idle', section: 'Needs you', progress: '0 of 1 · ready' },
  { step: 'checking', status: 'stuck', section: 'Needs you', progress: '0 of 1 · stuck' }
] as const)(
  'folds a same-headline $status task into one row with goal progress',
  async ({ step, status, section, progress }) => {
    const onToggleTask = vi.fn()
    const container = panel(
      board([goal()], [task('only', { title: LINE, step, status })]),
      undefined,
      onToggleTask
    )
    await flush()
    const list = container.querySelector(`ul[aria-label="${section}"]`)
    expect(list?.children.length).toBe(1)
    expect(list?.querySelectorAll(`li[aria-label="${LINE}"]`).length).toBe(1)
    const row = list?.querySelector('[data-orchestrator-task="only"]')
    expect(row?.querySelector('ul')).toBeNull()
    expect(row?.textContent).toContain('ENG-601')
    expect(row?.textContent).toContain(progress)
    expect(row?.querySelector('[aria-label="Urgent"]')).not.toBeNull()
    expect(row?.querySelectorAll('i').length).toBe(1)
    if (status === 'stuck') {
      expect(row?.querySelector('article.ask')).not.toBeNull()
      expect(button(container, 'Try once more')).toBeDefined()
    } else {
      await click(button(container, LINE))
      expect(onToggleTask).toHaveBeenCalledWith('only')
      if (step === 'ready') expect(button(container, 'Accept')).toBeDefined()
    }
  }
)

it('keeps a separate goal row when the only task has a different title', async () => {
  const container = panel(board([goal()], [task('different')]))
  await flush()
  const row = container.querySelector(`ul[aria-label="Working"] > li[aria-label="${LINE}"]`)
  expect(row?.querySelector('ul > li[data-orchestrator-task="different"]')).not.toBeNull()
})

it('keeps goal rows when a same-headline task has another task in a different section', async () => {
  const container = panel(
    board(
      [goal()],
      [task('same', { title: LINE }), task('accept', { step: 'ready', status: 'idle' })]
    )
  )
  await flush()
  for (const section of ['Working', 'Needs you']) {
    const row = container.querySelector(`ul[aria-label="${section}"] > li[aria-label="${LINE}"]`)
    expect(row?.querySelector('ul > li[data-orchestrator-task]')).not.toBeNull()
    expect(row?.querySelectorAll('i').length).toBe(2)
  }
})

it.each([false, true])('shows the timer answer with merge on its own %s', async (merging) => {
  const orchestrator = board([goal()], [task('a', { step: 'ready', status: 'idle' })])
  orchestrator.questions = [
    {
      id: 'q',
      taskId: 'a',
      text: 'Include archived sessions?',
      options: ['No'],
      suggested: 'No',
      askedAt: '2026-11-19T09:00:00Z',
      answer: { text: 'No', by: 'timeout', at: '2026-11-19T10:00:00Z' }
    }
  ]
  orchestrator.settings = { ...orchestrator.settings, autopilot: 'full', mergeOnItsOwn: merging }
  const container = panel(orchestrator)
  await flush()
  expect(container.textContent).toContain('Decided by the timer: No')
  const line = 'Moly chose for you on a question you did not answer. Check it, then Accept.'
  expect(container.textContent?.split(line)).toHaveLength(merging ? 1 : 2)
  expect(container.querySelectorAll('li[data-orchestrator-task="a"]')).toHaveLength(1)
  expect([...container.querySelectorAll('button')].some((b) => b.textContent === 'Accept')).toBe(
    !merging
  )
  expect(container.textContent).toContain(merging ? 'Working' : 'Needs you')
})

it('keeps Moly put-aside tasks visible with their reason and recovery actions', async () => {
  const resume = vi.fn(async () => {})
  const remove = vi.fn(async () => {})
  const onToggleTask = vi.fn()
  mockMoly({
    readWorkChecks: async () => ({}),
    workDestination: async () => null,
    resumeOrchestratorTask: resume,
    deleteOrchestratorTask: remove
  })
  const container = panel(
    board(
      [goal()],
      [
        task('stalled', { status: 'put-aside', putAside: { reason: 'restart-checks' } }),
        task('author', { status: 'put-aside', putAside: 'author' })
      ]
    ),
    undefined,
    onToggleTask
  )
  await flush()
  const needsYou = container.querySelector('ul[aria-label="Needs you"]')
  expect(needsYou?.textContent).toContain('Moly put this aside: its checks did not start')
  expect(
    needsYou?.querySelector('[title="Moly put this aside: its checks did not start"]')
  ).not.toBeNull()
  expect(needsYou?.querySelector('[data-orchestrator-task="stalled"]')).not.toBeNull()
  expect(needsYou?.querySelector('[data-orchestrator-task="author"]')).toBeNull()
  await click(button(container, 'Show the task'))
  expect(onToggleTask).toHaveBeenCalledExactlyOnceWith('stalled')
  expect(resume).not.toHaveBeenCalled()
  expect(remove).not.toHaveBeenCalled()
  await click(button(container, 'Try again'))
  expect(resume).toHaveBeenCalledExactlyOnceWith('p', 'stalled')
  await click(button(needsYou ?? container, 'Delete'))
  expect(remove).toHaveBeenCalledExactlyOnceWith('p', 'stalled')
  await click(button(container, 'Put aside 1'))
  const aside = container.querySelector('ul[aria-label="Put aside"]')
  expect(aside?.querySelector('[data-orchestrator-task="author"]')).not.toBeNull()
  expect(aside?.querySelector('[data-orchestrator-task="stalled"]')).toBeNull()
})

it('shows the worktree of a Moly put-aside task that has started', async () => {
  const show = vi.spyOn(store, 'selectTask').mockImplementation(() => {})
  const onToggleTask = vi.fn()
  const container = panel(
    board(
      [goal()],
      [
        task('stalled', {
          molyTaskId: 'worktree-task',
          status: 'put-aside',
          putAside: { reason: 'ask-why' }
        })
      ]
    ),
    undefined,
    onToggleTask
  )
  await flush()
  await click(button(container, 'Show the task'))
  expect(show).toHaveBeenCalledExactlyOnceWith('worktree-task')
  expect(onToggleTask).not.toHaveBeenCalled()
})

it('keeps the coloured put-aside count visible when folded and dates rows with the panel clock', async () => {
  vi.spyOn(hooks, 'useNow').mockReturnValue(new Date('2026-11-19T09:30:00.000Z'))
  const container = panel(
    board(
      [goal()],
      [
        task('parked', {
          status: 'put-aside',
          putAside: 'author',
          putAsideAt: '2026-11-17T09:30:00.000Z'
        })
      ]
    )
  )
  await flush()
  const fold = button(container, 'Put aside 1')
  expect(fold.getAttribute('aria-expanded')).toBe('false')
  expect(fold.querySelector('.badge')?.textContent).toBe('1')
  expect(container.querySelector('ul[aria-label="Put aside"]')).toBeNull()
  await click(fold)
  expect(fold.getAttribute('aria-expanded')).toBe('true')
  expect(fold.querySelector('.badge')?.textContent).toBe('1')
  expect(container.querySelector('ul[aria-label="Put aside"]')?.textContent).toContain(
    'You put it aside · 2 days ago'
  )
  await click(fold)
  expect(fold.querySelector('.badge')?.textContent).toBe('1')
  expect(container.querySelector('ul[aria-label="Put aside"]')).toBeNull()
})

it('offers one reminder for old author tasks and sends only their ids when deleting', async () => {
  vi.spyOn(hooks, 'useNow').mockReturnValue(new Date('2026-11-19T09:30:00.000Z'))
  const remove = vi.fn(async () => {})
  const keep = vi.fn(async () => {})
  mockMoly({
    readWorkChecks: async () => ({}),
    workDestination: async () => null,
    deleteOrchestratorForgottenAside: remove,
    keepOrchestratorAside: keep
  })
  const parked = (id: string, putAsideAt: string, moly = false): OrchestratorTask =>
    task(id, {
      status: 'put-aside',
      putAside: moly ? { reason: 'restart-checks' } : 'author',
      putAsideAt
    })
  const container = panel(
    board(
      [goal()],
      [
        parked('old-a', '2026-11-16T09:30:00.000Z'),
        parked('old-b', '2026-11-16T09:30:00.000Z'),
        parked('young', '2026-11-18T09:30:00.000Z'),
        parked('moly', '2026-11-16T09:30:00.000Z', true)
      ]
    )
  )
  await flush()
  expect(
    container.textContent?.match(/2 tasks have been put aside for over 2 days\./g)
  ).toHaveLength(1)
  await click(button(container, 'Keep them'))
  expect(keep).toHaveBeenCalledExactlyOnceWith('p')
  await click(button(container, 'Delete these 2'))
  expect(remove).not.toHaveBeenCalled()
  const reminder = button(container, 'Keep them').closest('p')
  const confirm = [...(reminder?.querySelectorAll('button') ?? [])].find(
    (entry) => entry.textContent === 'Delete'
  )
  expect(confirm).toBeDefined()
  if (!confirm) throw new Error('Missing delete confirmation')
  await click(confirm)
  expect(remove).toHaveBeenCalledExactlyOnceWith('p', ['old-a', 'old-b'])
})
