// @vitest-environment jsdom
import { act, createElement } from 'react'
import { beforeEach, expect, it, vi } from 'vitest'
import { defaultState } from '../../src/main/store'
import { HandOverDialog } from '../../src/renderer/src/components/HandOverDialog'
import { useMoly } from '../../src/renderer/src/store'
import { t } from '../../src/renderer/src/strings/t'
import type { Session } from '../../src/shared/types'
import { button, click, render } from '../fixtures/dom'
import { sessionOf, taskOf } from '../fixtures/session'

const onConfirm = vi.fn(async () => {})
const onClose = vi.fn()

function shown(...others: Session[]): HTMLDivElement {
  return shownFor(sessionOf('s', { taskId: 't', name: 'Sign in again' }), ...others)
}

function shownFor(handed: Session, ...others: Session[]): HTMLDivElement {
  const state = defaultState()
  state.tasks = [
    taskOf('t', { title: 'Plan features', branch: 'moly/plan', worktreePath: '/wt/plan' })
  ]
  state.sessions = [handed, ...others]
  useMoly.setState({ state })
  return render(createElement(HandOverDialog, { sessionId: 's', onConfirm, onClose })).container
}

const radio = (container: HTMLElement, name: string): HTMLInputElement => {
  const label = [...container.querySelectorAll('label')].find((one) =>
    one.textContent?.startsWith(name)
  )
  const input = label?.querySelector('input')
  if (!input) throw new Error(`No choice ${name}`)
  return input
}

const deleted = (container: HTMLElement): string[] =>
  [
    ...container.querySelectorAll(
      `ul[aria-label="${t('orchestrator.handOver.dialog.branchBody')}"] li`
    )
  ].map((item) => item.textContent ?? '')

beforeEach(() => {
  vi.clearAllMocks()
  useMoly.setState(useMoly.getInitialState(), true)
})

it('names the task and branch, and hands over only this session by default', async () => {
  const container = shown(sessionOf('o', { taskId: 't', name: 'Agent file' }))
  expect(container.textContent).toContain('Plan features · moly/plan')
  expect(radio(container, t('orchestrator.handOver.dialog.session')).checked).toBe(true)
  expect(container.textContent).toContain(
    t('orchestrator.handOver.dialog.sessionBody', { session: 'Sign in again' })
  )
  expect(container.textContent).toContain(t('orchestrator.handOver.dialog.sessionNote'))
  const confirm = button(container, t('orchestrator.handOver.dialog.confirmSession'))
  expect(confirm.className).toBe('btn btn-primary')
  await click(confirm)
  expect(onConfirm).toHaveBeenCalledExactlyOnceWith('session')
})

it('lists what the whole branch’s merge deletes and confirms with a red bin button', async () => {
  const container = shown(
    sessionOf('o', { taskId: 't', name: 'Agent file', status: 'running' }),
    sessionOf('old', { taskId: 't', archivedAt: '2026-12-01T10:00:00.000Z' }),
    sessionOf('elsewhere', { taskId: 'x', name: 'Elsewhere' })
  )
  await click(radio(container, t('orchestrator.handOver.dialog.branch')))
  expect(deleted(container)).toEqual([
    'moly/plan',
    '/wt/plan',
    'Sign in again',
    `Agent file${t('orchestrator.handOver.dialog.workingNow')}`,
    '1 earlier session'
  ])
  const confirm = button(container, t('orchestrator.handOver.dialog.confirmBranch'))
  expect(confirm.className).toBe('btn btn-danger')
  expect(confirm.querySelector('svg')).not.toBeNull()
  await click(confirm)
  expect(onConfirm).toHaveBeenCalledExactlyOnceWith('branch')
})

it('gives a task with one session the same choice, its list naming that one session', async () => {
  const container = shown()
  expect(container.textContent).toContain(
    t('orchestrator.handOver.dialog.sessionBodyAlone', { session: 'Sign in again' })
  )
  expect(deleted(container)).toEqual(['moly/plan', '/wt/plan', 'Sign in again'])
})

it('hands nothing over on Cancel', async () => {
  const container = shown()
  await click(button(container, t('common.cancel')))
  expect(onClose).toHaveBeenCalled()
  expect(onConfirm).not.toHaveBeenCalled()
})

it('offers only the whole branch while the session is mid-turn, and says why', () => {
  const container = shownFor(
    sessionOf('s', { taskId: 't', name: 'Sign in again', status: 'running' })
  )
  expect(radio(container, t('orchestrator.handOver.dialog.session')).disabled).toBe(true)
  expect(radio(container, t('orchestrator.handOver.dialog.branch')).checked).toBe(true)
  expect(container.textContent).toContain(
    t('orchestrator.handOver.sessionWorking', { session: 'Sign in again' })
  )
})

it('moves to the whole branch when the session starts a turn while the dialog is open', async () => {
  const container = shown()
  const state = useMoly.getState().state
  if (!state) throw new Error('No state')
  await act(async () =>
    useMoly.setState({
      state: {
        ...state,
        sessions: state.sessions.map((one) => ({ ...one, status: 'running' as const }))
      }
    })
  )
  expect(radio(container, t('orchestrator.handOver.dialog.branch')).checked).toBe(true)
  await click(button(container, t('orchestrator.handOver.dialog.confirmBranch')))
  expect(onConfirm).toHaveBeenCalledExactlyOnceWith('branch')
})
