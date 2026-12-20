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
  askToCommit: vi.fn(async () => {}),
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

function menuItems(container: HTMLElement): string[] {
  return [...container.querySelectorAll('[role="menuitem"]')].map(
    (element) => element.textContent ?? ''
  )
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
  await click(button(clash.container, 'More'))
  expect(menuItems(clash.container)).toEqual(['Try again', 'Save as patch'])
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
  { kind: 'refused', reason: 'unsaved', files: [] },
  { kind: 'clash', files: [], orchestrator: false },
  { kind: 'given', place: 1 }
])('does not offer Hide on the $kind bar', async (bar: Bar) => {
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

const fileList = (container: HTMLElement): (string | null)[] =>
  [...container.querySelectorAll(`ul[aria-label="${t('localMerge.bar.files')}"] li`)].map(
    (item) => item.textContent
  )

it('shows a refusal after Always merge in the bar, its files folded, with no error anywhere', async () => {
  const state = stateOf()
  const view = await shown({ kind: 'ask', ahead: 1, orchestrator: false }, state)
  const refused: Bar = {
    kind: 'refused',
    reason: 'uncommitted',
    files: ['src/app.ts', 'README.md'],
    waits: true
  }
  api.readLocalMerge.mockResolvedValue(refused)
  await click(button(view.container, 'Always merge'))
  const after = stateOf(
    {},
    { localMerge: { refused: { kind: 'uncommitted', files: [], tip: 'a' } } }
  )
  view.rerender(
    createElement(LocalMergeBar, { state: after, session: after.sessions[0], task: after.tasks[0] })
  )
  await flush()
  const { container } = view
  expect(container.textContent).toContain(
    '2 files are not saved in git yet, so nothing was merged. Will merge on its own once the files are saved.'
  )
  expect(container.textContent).not.toContain('session')
  expect(glyph(container)).toBe(t('status.warning'))
  expect(fileList(container)).toEqual([])
  expect(buttons(container)).toEqual(['Show files', 'Ask to commit', 'Try again', 'Save as patch'])
  await click(button(container, 'Show files'))
  expect(fileList(container)).toEqual(['src/app.ts', 'README.md'])
  await click(button(container, 'Hide files'))
  expect(fileList(container)).toEqual([])
  expect(useMoly.getState().actionErrors['s']).toBeUndefined()
  expect(useMoly.getState().appError).toBeNull()
  await click(button(container, 'Try again'))
  expect(api.mergeIntoLocal).toHaveBeenLastCalledWith('s', false)
  await click(button(container, 'Ask to commit'))
  expect(api.askToCommit).toHaveBeenCalledWith('s')
})

it.each<[Bar, string]>([
  [
    { kind: 'refused', reason: 'unsaved', files: ['README.md'] },
    '1 file in the local folder has changes not saved in git, so nothing was merged.'
  ],
  [
    { kind: 'refused', reason: 'untrackedDiffer', files: ['a.txt', 'b.txt'] },
    '2 files outside git in the local folder differ from this work, so nothing was merged.'
  ],
  [
    { kind: 'refused', reason: 'detached', target: 'main' },
    'The local folder is not on a branch, so nothing was merged. Switch it to main'
  ],
  [
    { kind: 'refused', reason: 'notOnTarget', current: 'other', target: 'main' },
    'The local folder is on other, not main, so nothing was merged.'
  ],
  [
    { kind: 'refused', reason: 'unsaved', files: ['README.md'], waits: true },
    '1 file in the local folder has changes not saved in git, so nothing was merged. Will merge on its own once the change is saved.'
  ],
  [
    { kind: 'refused', reason: 'notOnTarget', current: 'other', target: 'main', waits: true },
    'The local folder is on other, not main, so nothing was merged. Will merge on its own once it is back on main.'
  ],
  [
    { kind: 'refused', reason: 'untrackedDiffer', files: ['a.txt'], waits: true },
    'Will merge on its own once it is moved or deleted.'
  ]
])('says why the merge was refused in one line: %o', async (bar, text) => {
  const { container } = await shown(bar)
  expect(container.textContent).toContain(text)
  expect(buttons(container).includes('Show files')).toBe('files' in bar)
})

it('on a clash offers Fix it, keeps the rest in More and folds the files behind their count', async () => {
  const files = Array.from({ length: 12 }, (_, index) => `src/f${index}.ts`)
  const { container } = await shown({ kind: 'clash', files, orchestrator: true })
  expect(container.textContent).toContain(
    'Your folder changed in the same places as this work. The session could not combine them.'
  )
  expect(glyph(container)).toBe(t('status.warning'))
  expect(buttons(container)).toEqual(['Fix it', 'More', '12 files'])
  expect(fileList(container)).toEqual([])
  await click(button(container, '12 files'))
  expect(fileList(container)).toEqual(files)
  await click(button(container, 'Fix it'))
  expect(api.askSessionToFix).toHaveBeenCalledWith('s')
  await click(button(container, 'More'))
  expect(menuItems(container)).toEqual(['Try again', 'Give to orchestrator', 'Save as patch'])
  await click(button(container, 'Try again'))
  expect(api.mergeIntoLocal).toHaveBeenCalledWith('s', false)
  await click(button(container, 'More'))
  await click(button(container, 'Give to orchestrator'))
  await click(button(container, t('common.cancel')))
  expect(api.giveLocalMergeToOrchestrator).not.toHaveBeenCalled()
  await click(button(container, 'More'))
  await click(button(container, 'Save as patch'))
  expect(api.saveLocalMergePatch).toHaveBeenCalledWith('t')
})

it('closes More after a choice', async () => {
  const { container } = await shown({ kind: 'clash', files: ['a.ts'], orchestrator: false })
  const more = button(container, 'More')
  await click(more)
  expect(more.getAttribute('aria-expanded')).toBe('true')
  await click(button(container, 'Save as patch'))
  expect(container.querySelector('[role="menu"]')).toBeNull()
  expect(more.getAttribute('aria-expanded')).toBe('false')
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

it('folds the file list again when the bar turns to another refusal', async () => {
  const { container } = await shown({ kind: 'clash', files: ['a.ts'], orchestrator: false })
  await click(button(container, '1 file'))
  expect(fileList(container)).toEqual(['a.ts'])
  api.readLocalMerge.mockResolvedValue({ kind: 'refused', reason: 'uncommitted', files: ['b.ts'] })
  await act(async () => window.dispatchEvent(new Event('focus')))
  expect(container.textContent).toContain('1 file is not saved in git yet')
  expect(fileList(container)).toEqual([])
})
