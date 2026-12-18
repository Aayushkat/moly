// @vitest-environment jsdom
import { act, createElement } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { ScheduleDialog } from '../../src/renderer/src/components/ScheduleDialog'
import { clockTime, formatLocalDay } from '../../src/renderer/src/format'
import { t } from '../../src/renderer/src/strings/t'
import { MAX_MISSES, MAX_RUNS_PER_DAY } from '../../src/shared/schedule-time'
import type { AppState, Schedule } from '../../src/shared/types'
import { button, change, click, mockMoly, render } from '../fixtures/dom'
import { sessionOf, taskOf } from '../fixtures/session'
import { startState } from '../fixtures/start-accounts'

const onClose = vi.fn()
const saveSchedule = vi.fn(async () => {})
const removeSchedule = vi.fn(async () => {})
const resumeSchedule = vi.fn(async () => {})
const runScheduleNow = vi.fn(async () => 'started')

function stateWith(schedules: Schedule[] = []): AppState {
  const state = startState()
  state.spaces[0].identity.codexAccountIds = ['c']
  state.aiAccounts.push({
    id: 'c',
    label: 'C',
    vendor: 'codex',
    configDir: '/c',
    email: null,
    createdAt: ''
  })
  state.tasks = [taskOf('t', { projectId: 'p', title: 'Nightly' })]
  state.schedules = schedules
  return state
}

const saved = (patch: Partial<Schedule> = {}): Schedule => ({
  taskId: 't',
  agent: 'claude',
  prompt: 'Check PRs',
  days: [1, 3],
  time: '09:00',
  pausedAt: null,
  resumedAt: null,
  runs: [],
  ...patch
})

const shown = (state: AppState): HTMLDivElement =>
  render(createElement(ScheduleDialog, { state, taskId: 't', onClose })).container

async function typePrompt(container: HTMLElement, value: string): Promise<void> {
  const field = container.querySelector('textarea')
  if (!field) throw new Error('No prompt field')
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set?.call(field, value)
    field.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

const pressedDays = (container: HTMLElement): string[] =>
  [
    ...container.querySelectorAll(`[aria-label="${t('schedules.days')}"] [aria-pressed="true"]`)
  ].map((day) => day.textContent ?? '')

beforeEach(() => {
  vi.clearAllMocks()
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(2026, 11, 14, 8, 0))
  mockMoly({ saveSchedule, removeSchedule, resumeSchedule, runScheduleNow })
})
afterEach(() => {
  vi.useRealTimers()
})

it('starts a new schedule on the latest session’s agent, weekdays at 09:00, and saves it', async () => {
  const state = stateWith()
  state.sessions = [
    sessionOf('old', { taskId: 't', agent: 'claude', createdAt: '2026-12-01T00:00:00.000Z' }),
    sessionOf('new', { taskId: 't', agent: 'codex', createdAt: '2026-12-10T00:00:00.000Z' })
  ]
  const container = shown(state)
  expect(container.querySelector('[role="radio"][aria-checked="true"]')?.textContent).toMatch(
    /Codex$/
  )
  expect(pressedDays(container)).toEqual(['Mon', 'Tue', 'Wed', 'Thu', 'Fri'])
  expect(container.textContent).toContain(t('schedules.awake'))
  expect(button(container, t('schedules.save')).disabled).toBe(true)
  expect(container.textContent).not.toContain(t('schedules.runNow'))

  await typePrompt(container, 'Check the open pull requests')
  await click(button(container, 'Sun'))
  await click(button(container, 'Tue'))
  const time = container.querySelector<HTMLInputElement>('input[type="time"]')
  if (!time) throw new Error('No time field')
  await change(time, '07:30')
  await click(button(container, t('schedules.save')))
  expect(saveSchedule).toHaveBeenCalledExactlyOnceWith({
    taskId: 't',
    agent: 'codex',
    prompt: 'Check the open pull requests',
    days: [0, 1, 3, 4, 5],
    time: '07:30'
  })
  expect(onClose).toHaveBeenCalledOnce()
})

it('offers only the agents the space has', () => {
  const state = stateWith()
  state.spaces[0].identity.codexAccountIds = []
  const container = shown(state)
  const agents = [...container.querySelectorAll('[role="radio"]')]
  expect(agents.map((agent) => agent.textContent?.endsWith('Claude'))).toEqual([true])
})

it('says when and why a schedule paused with an icon and words, and resumes it', async () => {
  const pausedAt = new Date(2026, 11, 12, 9, 0).toISOString()
  const container = shown(stateWith([saved({ pausedAt })]))
  const status = container.querySelector('[role="status"]')
  expect(status?.querySelector('svg')).not.toBeNull()
  expect(status?.textContent).toContain(
    t('schedules.paused', {
      when: `${formatLocalDay(pausedAt)} ${clockTime(pausedAt)}`,
      count: MAX_MISSES
    })
  )
  expect(container.textContent).not.toContain(t('schedules.next', { when: '' }).trim())
  await click(button(container, t('schedules.resume')))
  expect(resumeSchedule).toHaveBeenCalledExactlyOnceWith('t')
})

it('lists recent runs by what became of them, each with an icon', () => {
  const state = stateWith([
    saved({
      runs: [
        { at: '2026-12-13T08:00:00.000Z', outcome: 'cap', sessionId: null },
        { at: '2026-12-12T08:00:00.000Z', outcome: 'missed', sessionId: null },
        { at: '2026-12-11T08:00:00.000Z', outcome: 'failed', sessionId: null },
        { at: '2026-12-10T12:00:00.000Z', outcome: 'started', sessionId: 'broke' },
        { at: '2026-12-10T08:00:00.000Z', outcome: 'started', sessionId: 'unseen' },
        { at: '2026-12-09T08:00:00.000Z', outcome: 'started', sessionId: 'seen' }
      ]
    })
  ])
  state.sessions = [
    sessionOf('broke', { taskId: 't', unread: false, status: 'error' }),
    sessionOf('unseen', { taskId: 't', unread: true, status: 'idle' }),
    sessionOf('seen', { taskId: 't', unread: false, status: 'idle' })
  ]
  const rows = [...shown(state).querySelectorAll(`[aria-label="${t('schedules.recent')}"] li`)]
  expect(rows.map((row) => row.lastElementChild?.textContent)).toEqual([
    t('schedules.outcome.cap'),
    t('schedules.outcome.missed'),
    t('schedules.outcome.failed'),
    t('schedules.outcome.failed'),
    t('schedules.outcome.unopened'),
    t('schedules.outcome.started')
  ])
  expect(rows.every((row) => row.querySelector('svg'))).toBe(true)
})

it('shows the next run of a running schedule', () => {
  const container = shown(stateWith([saved()]))
  expect(container.textContent).toContain(t('schedules.next', { when: 'Mon 09:00' }))
})

it('says why Run now did not start at the daily cap, and holds it while edits are unsaved', async () => {
  runScheduleNow.mockResolvedValueOnce('cap')
  const container = shown(stateWith([saved()]))
  await click(button(container, t('schedules.runNow')))
  expect(runScheduleNow).toHaveBeenCalledExactlyOnceWith('t')
  expect(container.querySelector('[role="alert"]')?.textContent).toBe(
    t('schedules.runRefused.cap', { count: MAX_RUNS_PER_DAY })
  )

  await click(button(container, t('schedules.runNow')))
  expect(container.querySelector('[role="status"]')?.textContent).toBe(t('schedules.runStarted'))

  await typePrompt(container, 'Something else')
  expect(button(container, t('schedules.runNow')).disabled).toBe(true)
})

it('removes the schedule', async () => {
  const container = shown(stateWith([saved()]))
  await click(button(container, t('schedules.remove')))
  expect(removeSchedule).toHaveBeenCalledExactlyOnceWith('t')
  expect(onClose).toHaveBeenCalledOnce()
})

it('will not save a schedule on an agent the space no longer offers', () => {
  const state = stateWith([saved({ agent: 'codex' })])
  state.spaces[0].identity.codexAccountIds = []
  const container = shown(state)
  expect(container.querySelector('[role="radio"][aria-checked="true"]')).toBeNull()
  expect(button(container, t('schedules.save')).disabled).toBe(true)
})
