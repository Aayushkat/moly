// @vitest-environment jsdom
import { act, createElement } from 'react'
import { beforeEach, expect, it, vi } from 'vitest'
import { defaultState } from '../../src/main/store'
import { LocalMergeBar } from '../../src/renderer/src/components/LocalMergeBar'
import { useMoly } from '../../src/renderer/src/store'
import { t } from '../../src/renderer/src/strings/t'
import { reduceOrchestrator } from '../../src/shared/orchestrator/reducer'
import { newOrchestrator, type OrchestratorEvent } from '../../src/shared/orchestrator/state'
import type { AppState, LocalMergeBar as Bar, Session, Task } from '../../src/shared/types'
import { button, click, flush, mockMoly, render } from '../fixtures/dom'
import { TASK_PLAN } from '../fixtures/orchestrator'
import { sessionOf, taskOf } from '../fixtures/session'

const api = {
  readLocalMerge: vi.fn(async (): Promise<Bar> => ({ kind: 'none' })),
  mergeIntoLocal: vi.fn(async () => {}),
  hideLocalMerge: vi.fn(async () => {}),
  undoLocalMerge: vi.fn(async () => {}),
  notNowLocalMerge: vi.fn(async () => {}),
  giveLocalMergeToOrchestrator: vi.fn(async () => {}),
  askSessionToFix: vi.fn(async () => {}),
  saveLocalMergePatch: vi.fn(async () => {}),
  openProjectFolder: vi.fn(async () => {}),
  openOrchestrator: vi.fn(async () => ({ sessionId: 'home-chat', created: false })),
  openSession: vi.fn(async () => {})
}

beforeEach(() => {
  for (const mock of Object.values(api)) mock.mockClear()
  mockMoly(api)
  useMoly.setState(useMoly.getInitialState(), true)
})

function stateOf(session: Partial<Session> = {}, task: Partial<Task> = {}): AppState {
  const state = defaultState()
  state.tasks = [taskOf('t', { projectId: 'p', ...task })]
  state.sessions = [sessionOf('s', { taskId: 't', ...session })]
  return state
}

async function shown(bar: Bar, state = stateOf()): Promise<ReturnType<typeof render>> {
  api.readLocalMerge.mockResolvedValue(bar)
  useMoly.setState({ state })
  const view = render(
    createElement(LocalMergeBar, { state, session: state.sessions[0], task: state.tasks[0] })
  )
  await flush()
  return view
}

function glyph(container: HTMLElement): string | null | undefined {
  return container.querySelector('svg[role="img"]')?.getAttribute('aria-label')
}

function buttons(container: HTMLElement): string[] {
  return [...container.querySelectorAll('button')].map((element) => element.textContent ?? '')
}

it('asks with the count of commits not in the folder and wires each choice', async () => {
  const { container } = await shown({ kind: 'ask', ahead: 3, orchestrator: true })
  expect(api.readLocalMerge).toHaveBeenCalledWith('s')
  expect(container.textContent).toContain('3 commits are not in your local folder yet.')
  expect(glyph(container)).toBe(t('status.info'))
  expect(buttons(container)).toEqual([
    'Merge into local folder',
    'Give to orchestrator',
    'Always merge',
    'Save as patch',
    'Not now'
  ])
  await click(button(container, 'Merge into local folder'))
  expect(api.mergeIntoLocal).toHaveBeenLastCalledWith('s', false)
  await click(button(container, 'Always merge'))
  expect(api.mergeIntoLocal).toHaveBeenLastCalledWith('s', true)
  await click(button(container, 'Give to orchestrator'))
  await click(button(container, t('orchestrator.handOver.dialog.confirmSession')))
  expect(api.giveLocalMergeToOrchestrator).toHaveBeenCalledWith('s', 'session')
  await click(button(container, 'Save as patch'))
  expect(api.saveLocalMergePatch).toHaveBeenCalledWith('t')
  await click(button(container, 'Not now'))
  expect(api.notNowLocalMerge).toHaveBeenCalledWith('t')
})

it('reads the bar again once the task’s record changes', async () => {
  const before = stateOf()
  const view = await shown({ kind: 'ask', ahead: 1, orchestrator: false }, before)
  expect(view.container.textContent).toContain('1 commit is not in your local folder yet.')
  api.readLocalMerge.mockResolvedValue({ kind: 'merged' })
  const after = stateOf({}, { localMerge: { merge: { before: 'a', commit: 'b', tip: 'c' } } })
  view.rerender(
    createElement(LocalMergeBar, { state: after, session: after.sessions[0], task: after.tasks[0] })
  )
  await flush()
  expect(view.container.textContent).toContain('Merged into your local folder.')
})

it('reads the bar again on a return to the window, keeping the old one meanwhile', async () => {
  const { container } = await shown({ kind: 'merged' })
  let answer: (bar: Bar) => void = () => {}
  api.readLocalMerge.mockReturnValue(new Promise((resolve) => (answer = resolve)))
  await act(async () => window.dispatchEvent(new Event('focus')))
  expect(api.readLocalMerge).toHaveBeenCalledTimes(2)
  expect(container.textContent).toContain('Merged into your local folder.')
  await act(async () => answer({ kind: 'ask', ahead: 2, orchestrator: false }))
  expect(container.textContent).toContain('2 commits are not in your local folder yet.')
})

it('shows a failed action, reads the bar again and stays usable', async () => {
  const state = stateOf()
  useMoly.setState({ state })
  const { container } = await shown({ kind: 'merged' }, state)
  api.undoLocalMerge.mockRejectedValueOnce(new Error('main has changed since the merge'))
  await click(button(container, 'Undo'))
  await flush()
  expect(useMoly.getState().actionErrors['s']).toBe('main has changed since the merge')
  expect(api.readLocalMerge).toHaveBeenCalledTimes(2)
  expect(button(container, 'Undo').disabled).toBe(false)
})

it('leaves out Give to orchestrator where the project has no orchestrator', async () => {
  const ask = await shown({ kind: 'ask', ahead: 2, orchestrator: false })
  expect(buttons(ask.container)).not.toContain('Give to orchestrator')
  const clash = await shown({ kind: 'clash', files: ['a.ts'], orchestrator: false })
  expect(buttons(clash.container)).toEqual([
    'Ask the session to fix it',
    'Try again',
    'Save as patch'
  ])
})

it('after a merge offers Undo and Open folder under a check', async () => {
  const { container } = await shown({ kind: 'merged' })
  expect(container.textContent).toContain('Merged into your local folder.')
  expect(glyph(container)).toBe(t('status.done'))
  await click(button(container, 'Undo'))
  expect(api.undoLocalMerge).toHaveBeenCalledWith('t')
  await click(button(container, 'Open folder'))
  expect(api.openProjectFolder).toHaveBeenCalledWith('p')
})

it('hides the merged bar through the task action and rereads the hidden record', async () => {
  const before = stateOf(
    {},
    {
      localMerge: { merge: { before: 'a', commit: 'b', tip: 'c', sessionId: 's' } }
    }
  )
  const view = await shown({ kind: 'merged' }, before)
  const hide = view.container.querySelector<HTMLButtonElement>(
    `button[aria-label="${t('localMerge.bar.hide')}"]`
  )
  expect(hide?.title).toBe(t('localMerge.bar.hide'))
  if (!hide) throw new Error('Hide button is missing')
  await click(hide)
  expect(api.hideLocalMerge).toHaveBeenCalledExactlyOnceWith('t')
  const after = stateOf(
    {},
    {
      localMerge: { merge: { before: 'a', commit: 'b', tip: 'c', sessionId: 's', hidden: true } }
    }
  )
  api.readLocalMerge.mockResolvedValue({ kind: 'none' })
  view.rerender(
    createElement(LocalMergeBar, {
      state: after,
      session: after.sessions[0],
      task: after.tasks[0]
    })
  )
  await flush()
  expect(view.container.textContent).toBe('')
})

it.each<Bar>([
  { kind: 'ask', ahead: 1, orchestrator: false },
  { kind: 'in-folder' },
  { kind: 'unsaved', files: [] },
  { kind: 'clash', files: [], orchestrator: false },
  { kind: 'given', place: 1 }
])('does not offer Hide on the $kind bar', async (bar) => {
  const { container } = await shown(bar)
  expect(container.querySelector(`button[aria-label="${t('localMerge.bar.hide')}"]`)).toBeNull()
})

it('says the work is in the folder already under a check and opens the folder', async () => {
  const { container } = await shown({ kind: 'in-folder' })
  expect(container.textContent).toContain(t('localMerge.bar.inFolder'))
  expect(glyph(container)).toBe(t('status.done'))
  expect(buttons(container)).toEqual(['Open folder'])
  await click(button(container, 'Open folder'))
  expect(api.openProjectFolder).toHaveBeenCalledWith('p')
})

it('lists the unsaved files under a triangle and tries again', async () => {
  const { container } = await shown({ kind: 'unsaved', files: ['src/app.ts', 'README.md'] })
  expect(container.textContent).toContain(t('localMerge.bar.unsaved'))
  expect(glyph(container)).toBe(t('status.warning'))
  const files = container.querySelector(`ul[aria-label="${t('localMerge.bar.files')}"]`)
  expect([...(files?.querySelectorAll('li') ?? [])].map((item) => item.textContent)).toEqual([
    'src/app.ts',
    'README.md'
  ])
  await click(button(container, 'Try again'))
  expect(api.mergeIntoLocal).toHaveBeenCalledWith('s', false)
  await click(button(container, 'Save as patch'))
  expect(api.saveLocalMergePatch).toHaveBeenCalledWith('t')
})

it('names the clashing files; asks the session to fix them, tries again, gives or saves the work', async () => {
  const { container } = await shown({ kind: 'clash', files: ['src/app.ts'], orchestrator: true })
  expect(container.textContent).toContain(t('localMerge.bar.clash'))
  expect(container.textContent).toContain('src/app.ts')
  expect(glyph(container)).toBe(t('status.warning'))
  await click(button(container, 'Ask the session to fix it'))
  expect(api.askSessionToFix).toHaveBeenCalledWith('s')
  await click(button(container, 'Try again'))
  expect(api.mergeIntoLocal).toHaveBeenCalledWith('s', false)
  await click(button(container, 'Give to orchestrator'))
  await click(button(container, t('common.cancel')))
  expect(api.giveLocalMergeToOrchestrator).not.toHaveBeenCalled()
  await click(button(container, 'Save as patch'))
  expect(api.saveLocalMergePatch).toHaveBeenCalledWith('t')
})

it('a clash git named no files for shows no file list', async () => {
  const { container } = await shown({ kind: 'clash', files: [], orchestrator: false })
  expect(container.querySelector('ul')).toBeNull()
})

it('shows a handed-over task’s place in the queue and opens it in the orchestrator', async () => {
  const at = '2026-11-20T08:00:00.000Z'
  const events: OrchestratorEvent[] = [
    {
      type: 'goal-added',
      at,
      goal: { id: 'g', text: 'Ship', source: { kind: 'words' }, urgent: false }
    },
    {
      type: 'tasks-planned',
      at,
      goalId: 'g',
      tasks: [{ id: 'o', title: 'Ship it', dependsOn: [], ...TASK_PLAN }]
    },
    { type: 'task-started', at, taskId: 'o', molyTaskId: 't' }
  ]
  useMoly.setState({
    orchestrators: { p: events.reduce(reduceOrchestrator, newOrchestrator('p', [])) }
  })
  const { container } = await shown(
    { kind: 'given', place: 2 },
    stateOf({}, { localMerge: { given: true } })
  )
  expect(container.textContent).toContain('With the orchestrator: number 2 in its merge queue.')
  expect(glyph(container)).toBe(t('status.info'))
  await click(button(container, 'Open in orchestrator'))
  await flush()
  expect(api.openOrchestrator).toHaveBeenCalledWith('p')
  expect(useMoly.getState().orchestratorPanels['p']?.openTaskId).toBe('o')
})

it('shows nothing and reads nothing while a turn runs', async () => {
  const { container } = await shown({ kind: 'merged' }, stateOf({ status: 'running' }))
  expect(api.readLocalMerge).not.toHaveBeenCalled()
  expect(container.textContent).toBe('')
})

it('shows nothing under a session the orchestrator leads', async () => {
  const { container } = await shown({ kind: 'merged' }, stateOf({}, { builderSessionId: 's' }))
  expect(api.readLocalMerge).not.toHaveBeenCalled()
  expect(container.textContent).toBe('')
})

it('reads again once the turn ends and hides the bar read before it', async () => {
  const state = stateOf({ status: 'running' })
  const view = await shown({ kind: 'ask', ahead: 1, orchestrator: false }, state)
  const idle = stateOf()
  view.rerender(
    createElement(LocalMergeBar, { state: idle, session: idle.sessions[0], task: idle.tasks[0] })
  )
  await flush()
  expect(api.readLocalMerge).toHaveBeenCalledTimes(1)
  expect(view.container.textContent).toContain('1 commit is not in your local folder yet.')
  view.rerender(
    createElement(LocalMergeBar, { state, session: state.sessions[0], task: state.tasks[0] })
  )
  expect(view.container.textContent).toBe('')
})
