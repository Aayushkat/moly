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
import * as hooks from '../../src/renderer/src/hooks'
import { TASK_PLAN } from '../fixtures/orchestrator'

afterEach(() => vi.restoreAllMocks())

const hold = vi.fn(async () => {})
const move = vi.fn(async () => {})
const cancel = vi.fn(async () => {})

beforeEach(() => {
  hold.mockClear()
  move.mockClear()
  cancel.mockClear()
  mockMoly({
    readWorkChecks: async () => ({}),
    workDestination: async () => null,
    holdOrchestratorGoal: hold,
    moveOrchestratorGoal: move,
    cancelOrchestratorGoal: cancel
  })
  vi.spyOn(hooks, 'useNow').mockReturnValue(new Date(2026, 10, 19, 12, 0))
})

const goal = (id: string, patch: Partial<OrchestratorGoal> = {}): OrchestratorGoal => ({
  id,
  text: `Goal ${id}`,
  source: {
    kind: 'ticket',
    ticket: { provider: 'linear', id: `ENG-${id}`, title: `Goal ${id}`, url: `https://x/${id}` }
  },
  urgent: false,
  addedAt: '2026-11-18T09:00:00.000Z',
  plan: { state: 'planned' },
  ...patch
})

const task = (id: string, goalId: string, title = `Task ${id}`): OrchestratorTask => ({
  id,
  goalId,
  title,
  dependsOn: [],
  molyTaskId: null,
  step: 'building',
  status: 'running',
  waitsUntil: null,
  ...TASK_PLAN
})

function panel(goals: OrchestratorGoal[], tasks: OrchestratorTask[]): HTMLElement {
  const orchestrator: OrchestratorState = { ...newOrchestrator('p', []), goals, tasks }
  return render(
    createElement(OrchestratorTasks, {
      state: defaultState(),
      orchestrator,
      shown: null,
      openTaskId: null,
      onToggleTask: () => {},
      onTalk: () => {},
      onSettings: () => {}
    })
  ).container
}

const entry = (container: HTMLElement, name: string): HTMLElement => {
  const found = [...container.querySelectorAll<HTMLElement>('[role="menuitem"]')].filter((item) =>
    item.textContent?.startsWith(name)
  )
  if (found.length !== 1) throw new Error(`Expected one menu entry: ${name}, got ${found.length}`)
  return found[0]
}

const openMenu = (container: HTMLElement, title: string): Promise<void> =>
  click(button(container, `Actions for ${title}`))

it('shows Hold and the menu on hover or focus, and Hold holds the goal', async () => {
  const container = panel([goal('1')], [task('a', '1'), task('b', '1')])
  await flush()
  const holdButton = button(container, 'Hold Goal 1')
  const menuButton = button(container, 'Actions for Goal 1')
  for (const control of [holdButton, menuButton]) {
    expect(control.className).toContain('opacity-0')
    expect(control.className).toContain('group-hover:opacity-100')
    expect(control.className).toContain('group-has-[:focus-visible]:opacity-100')
    expect(control.className).toContain(' focus-visible:opacity-100')
    expect(control.closest('.group')?.contains(container.querySelector('li li'))).toBe(false)
  }
  await click(holdButton)
  expect(hold).toHaveBeenCalledWith('p', '1')
})

it('offers Hold, Take it next, Move to the end and Drop in a menu with hints', async () => {
  const container = panel([goal('1')], [task('a', '1'), task('b', '1')])
  await flush()
  const menuButton = button(container, 'Actions for Goal 1')
  expect(menuButton.getAttribute('aria-expanded')).toBe('false')
  await openMenu(container, 'Goal 1')
  expect(menuButton.getAttribute('aria-expanded')).toBe('true')
  expect(container.querySelector('[role="menu"]')).not.toBeNull()
  expect(entry(container, 'Hold').textContent).toContain('Stops at a safe point')
  expect(entry(container, 'Take it next').textContent).toContain('before every other queued goal')
  entry(container, 'Move to the end')
  entry(container, 'Drop the goal…')

  await click(entry(container, 'Take it next'))
  expect(move).toHaveBeenLastCalledWith('p', '1', 'next')
  expect(container.querySelector('[role="menu"]')).toBeNull()

  await openMenu(container, 'Goal 1')
  await click(entry(container, 'Move to the end'))
  expect(move).toHaveBeenLastCalledWith('p', '1', 'end')

  await openMenu(container, 'Goal 1')
  await click(entry(container, 'Hold'))
  expect(hold).toHaveBeenCalledWith('p', '1')
})

it('asks before dropping and drops only on the second click', async () => {
  const container = panel([goal('1')], [task('a', '1'), task('b', '1')])
  await flush()
  await openMenu(container, 'Goal 1')
  await click(entry(container, 'Drop the goal…'))
  expect(cancel).not.toHaveBeenCalled()
  expect(container.textContent).toContain('Drop it and delete its worktrees?')
  expect(document.activeElement).toBe(button(container, 'Keep'))

  await click(button(container, 'Keep'))
  expect(cancel).not.toHaveBeenCalled()
  expect(container.textContent).not.toContain('Drop it and delete its worktrees?')
  expect(document.activeElement).toBe(button(container, 'Hold Goal 1'))

  await openMenu(container, 'Goal 1')
  await click(entry(container, 'Drop the goal…'))
  await click(button(container, 'Drop'))
  expect(cancel).toHaveBeenCalledWith('p', '1')
})

it('puts the same controls on a goal folded into its one task and on a goal being planned', async () => {
  const container = panel(
    [goal('1'), goal('2', { plan: { state: 'planning', plannerSessionId: null } })],
    [task('a', '1', 'Goal 1')]
  )
  await flush()
  await click(button(container, 'Hold Goal 1'))
  expect(hold).toHaveBeenLastCalledWith('p', '1')
  await click(button(container, 'Hold Goal 2'))
  expect(hold).toHaveBeenLastCalledWith('p', '2')
  await openMenu(container, 'Goal 2')
  await click(entry(container, 'Move to the end'))
  expect(move).toHaveBeenLastCalledWith('p', '2', 'end')
})

it('puts the controls on a stuck folded goal but not on a goal whose plan failed', async () => {
  const container = panel(
    [goal('1'), goal('2', { plan: { state: 'failed', reason: 'no-plan' } })],
    [{ ...task('a', '1', 'Goal 1'), step: 'checking', status: 'stuck' }]
  )
  await flush()
  await click(button(container, 'Hold Goal 1'))
  expect(hold).toHaveBeenLastCalledWith('p', '1')
  expect(() => button(container, 'Hold Goal 2')).toThrow()
})

it('returns focus to Clear all after Keep', async () => {
  const container = panel(
    [goal('1')],
    [{ ...task('a', '1'), status: 'put-aside', putAside: 'author' }]
  )
  await flush()
  await click(button(container, 'Put aside 1'))
  await click(button(container, 'Clear all'))
  expect(document.activeElement).toBe(button(container, 'Keep'))
  await click(button(container, 'Keep'))
  expect(document.activeElement).toBe(button(container, 'Clear all'))
})
