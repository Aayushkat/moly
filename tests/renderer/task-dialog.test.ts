import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { AppState, MolyApi, Session, SessionStatus, Task } from '../../src/shared/types'
import { defaultState } from '../../src/main/store'
import { sessionOf, taskOf } from '../fixtures/session'
import {
  apply,
  closeNewTask,
  noteWarning,
  openNewTask,
  select,
  submitNewTask,
  useMoly
} from '../../src/renderer/src/store'
import { t } from '../../src/renderer/src/strings/t'

const initial = useMoly.getState()
const input = { projectId: 'p', title: 'Second', agent: 'claude' } as const

function inTask(id: string, taskId: string, status: SessionStatus): Session {
  return sessionOf(id, { taskId, status })
}

function stateWith(...sessions: Session[]): AppState {
  return { ...defaultState(), sessions }
}

function stubMoly(overrides: Partial<MolyApi>): void {
  vi.stubGlobal('window', {
    moly: { openSession: async () => {}, getOptions: async () => [], ...overrides }
  })
}

const created = (sessionId: string): { task: Task; session: Session } => ({
  task: taskOf('t'),
  session: inTask(sessionId, 't', 'idle')
})

beforeEach(() => {
  useMoly.setState(initial, true)
})

afterEach(() => {
  vi.unstubAllGlobals()
})

it('a created task selects its session without starting it again and closes the dialog', async () => {
  const openSession = vi.fn(async () => {})
  stubMoly({ createTask: async () => created('new'), openSession })
  openNewTask(null)

  await submitNewTask(input)

  expect(useMoly.getState()).toMatchObject({ selectedSessionId: 'new', newTask: null })
  expect(openSession).not.toHaveBeenCalled()
})

it('created tasks and later selections ask their chat to focus the composer', async () => {
  stubMoly({ createTask: async () => created('new') })
  openNewTask(null)

  await submitNewTask(input)
  expect(useMoly.getState().composerFocusFor).toBe('new')

  select('other')
  expect(useMoly.getState().composerFocusFor).toBe('other')
})

it('a task created after Cancel is still opened', async () => {
  stubMoly({
    createTask: async () => {
      closeNewTask()
      return created('new')
    }
  })
  select('open-chat')
  openNewTask(null)

  await submitNewTask(input)

  expect(useMoly.getState().selectedSessionId).toBe('new')
})

it('a failure goes back to the open dialog; after Cancel it shows in the banner', async () => {
  const failure = new Error('Git operation failed')
  stubMoly({ createTask: () => Promise.reject(failure) })
  openNewTask(null)

  await expect(submitNewTask(input)).rejects.toBe(failure)
  expect(useMoly.getState().appError).toBeNull()

  stubMoly({
    createTask: async () => {
      closeNewTask()
      throw failure
    }
  })
  openNewTask(null)

  await submitNewTask(input)
  expect(useMoly.getState().appError).toBe('Git operation failed')
})

it('the another-agent warning clears when no other session in the task is running', () => {
  apply({
    type: 'state',
    state: stateWith(inTask('claude', 't', 'running'), inTask('codex', 't', 'idle'))
  })
  noteWarning('codex', 'another-agent-active')
  expect(useMoly.getState().warned).toEqual(['codex'])

  apply({
    type: 'state',
    state: stateWith(inTask('claude', 't', 'idle'), inTask('codex', 't', 'idle'))
  })
  expect(useMoly.getState().warned).toEqual([])
})

it('the another-agent warning ignores running sessions of other tasks', () => {
  apply({
    type: 'state',
    state: stateWith(inTask('claude', 't', 'running'), inTask('codex', 't', 'idle'))
  })
  noteWarning('codex', 'another-agent-active')
  expect(useMoly.getState().warned).toEqual(['codex'])

  apply({
    type: 'state',
    state: stateWith(inTask('claude', 'other', 'running'), inTask('codex', 't', 'idle'))
  })

  expect(useMoly.getState().warned).toEqual([])
})

it('a late prompt reply cannot revive the warning after the other agent stopped', () => {
  apply({
    type: 'state',
    state: stateWith(inTask('claude', 't', 'idle'), inTask('codex', 't', 'idle'))
  })
  noteWarning('codex', 'another-agent-active')
  expect(useMoly.getState().warned).toEqual([])
})

it('an error banner from one session is gone once another session opens', () => {
  stubMoly({})
  useMoly.setState({ appError: t('errors.taskFolderMissing', { path: '/a' }) })

  select('b')

  expect(useMoly.getState().appError).toBeNull()
})

it('creates a ticket task and selects the session without sending a second prompt', async () => {
  const createTaskFromTicket = vi.fn(async () => created('ticket-session'))
  const sendPrompt = vi.fn()
  stubMoly({ createTaskFromTicket, sendPrompt })
  openNewTask('p')
  const ticketInput = {
    projectId: 'p',
    agent: 'claude' as const,
    ticket: {
      provider: 'linear' as const,
      id: 'ENG-12',
      title: 'Fix login bug',
      body: 'Fix it',
      state: 'Open',
      url: 'https://linear.app/test/issue/ENG-12'
    }
  }
  await submitNewTask(ticketInput)
  expect(createTaskFromTicket).toHaveBeenCalledWith(ticketInput)
  expect(sendPrompt).not.toHaveBeenCalled()
  expect(useMoly.getState()).toMatchObject({ selectedSessionId: 'ticket-session', newTask: null })
})
