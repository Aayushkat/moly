import { afterEach, expect, it, vi, type Mock } from 'vitest'
import {
  PREPARE_LIMIT_MS,
  QuitController,
  RestartCancelled,
  SAVE_LIMIT_MS,
  bounded,
  workingSessions,
  type ExitKind,
  type ExitMode,
  type PrepareHooks,
  type QuitChoice,
  type RestartProgress,
  type StopProblem,
  type WorkingSession
} from '../../src/main/soft-restart'
import {
  restartAction,
  restartBody,
  restartDocument,
  restartTitle
} from '../../src/main/restart-page'
import { defaultState } from '../../src/main/store'
import { sessionOf, taskOf } from '../fixtures/session'
import { t } from '../../src/renderer/src/strings/t'
import { TURN_GRACE_MS } from '../../src/main/agents/session-manager'
import { appMenuTemplate } from '../../src/main/app-menu'

it('lists turns, background commands and queued prompts across spaces, excluding idle sessions', () => {
  const state = defaultState()
  const space = state.spaces[0]
  state.spaces.push({ ...space, id: 'other', name: 'Other space' })
  state.projects = [
    {
      id: 'p',
      spaceId: space.id,
      name: 'Project',
      slug: 'p',
      secrets: [],
      overrides: {},
      repoPath: '/repo'
    },
    {
      id: 'q',
      spaceId: 'other',
      name: 'Other',
      slug: 'q',
      secrets: [],
      overrides: {},
      repoPath: '/other'
    }
  ]
  state.tasks = [taskOf('a', { projectId: 'p' }), taskOf('b', { projectId: 'q' })]
  state.sessions = [
    sessionOf('a', { taskId: 'a' }),
    sessionOf('b', { taskId: 'b' }),
    sessionOf('idle')
  ]
  state.pendingPrompts = [
    {
      id: 'queued',
      fromSessionId: null,
      startsTurn: true,
      sessionId: 'b',
      status: 'queued',
      text: 'next',
      origin: 'user',
      images: [],
      createdAt: ''
    }
  ]
  const result = workingSessions(state, (id) => ({
    turn: id === 'a',
    background: [],
    live: id === 'b'
  }))
  expect(result.map(({ id, space, work }) => ({ id, space, work }))).toEqual([
    { id: 'a', space: space.name, work: [t('quit.turn')] },
    { id: 'b', space: 'Other space', work: [t('quit.background'), t('quit.queued.one')] }
  ])
  state.pendingPrompts.push({ ...state.pendingPrompts[0], id: 'second' })
  expect(
    workingSessions(state, () => ({ turn: false, background: [], live: false }))[0].work
  ).toEqual([t('quit.queued.many', { count: 2 })])
})

afterEach(() => {
  vi.useRealTimers()
})

function fixture(
  working = true,
  choice: QuitChoice = 'cancel'
): {
  deps: {
    working: () => WorkingSession[]
    choose: Mock<(sessions: WorkingSession[], signal: AbortSignal) => Promise<QuitChoice>>
    prepare: Mock<(mode: ExitMode, hooks: PrepareHooks) => Promise<void>>
    stop: Mock<() => Promise<StopProblem[]>>
    recordQuit: Mock<() => void>
    exit: Mock<(kind: ExitKind, problems: StopProblem[]) => Promise<void>>
    present: Mock<(progress: RestartProgress | null) => void>
    focus: Mock<() => void>
    log: Mock<(line: string) => void>
    report: Mock
  }
  controller: QuitController
} {
  const deps = {
    working: () =>
      working ? [{ id: 's', space: 'Space', name: 'Session', turn: true, work: ['Turn'] }] : [],
    choose: vi.fn<(sessions: WorkingSession[], signal: AbortSignal) => Promise<QuitChoice>>(
      async () => choice
    ),
    prepare: vi.fn<(mode: ExitMode, hooks: PrepareHooks) => Promise<void>>(async () => {}),
    stop: vi.fn<() => Promise<StopProblem[]>>(async () => []),
    recordQuit: vi.fn<() => void>(),
    exit: vi.fn<(kind: ExitKind, problems: StopProblem[]) => Promise<void>>(async () => {}),
    present: vi.fn<(progress: RestartProgress | null) => void>(),
    focus: vi.fn<() => void>(),
    log: vi.fn<(line: string) => void>(),
    report: vi.fn()
  }
  return { deps, controller: new QuitController(deps) }
}

const states = (progress: RestartProgress | null): string =>
  progress ? progress.steps.map(({ state }) => state).join(' ') : 'closed'

it.each(['soft-quit', 'quit', 'cancel'] as const)(
  'honors the %s choice, saves before exiting and never relaunches',
  async (choice) => {
    const { deps, controller } = fixture(true, choice)
    await controller.request()
    expect(deps.choose).toHaveBeenCalledOnce()
    if (choice === 'cancel') {
      expect(deps.prepare).not.toHaveBeenCalled()
      expect(deps.exit).not.toHaveBeenCalled()
    } else {
      expect(deps.prepare).toHaveBeenCalledWith(choice, expect.anything())
      expect(deps.exit).toHaveBeenCalledWith('quit', [])
      expect(deps.prepare.mock.invocationCallOrder[0]).toBeLessThan(
        deps.stop.mock.invocationCallOrder[0]
      )
      expect(deps.stop.mock.invocationCallOrder[0]).toBeLessThan(
        deps.exit.mock.invocationCallOrder[0]
      )
    }
  }
)

it('soft quit shows the quit progress window, and Quit now skips it', async () => {
  const soft = fixture(true, 'soft-quit')
  await soft.controller.request()
  expect(soft.deps.present.mock.calls[0][0]).toMatchObject({ quit: true })
  expect(soft.deps.log).toHaveBeenCalledWith('Quit: preparing started')
  const now = fixture(true, 'quit')
  await now.controller.request()
  expect(now.deps.present.mock.calls.filter(([progress]) => progress)).toEqual([])
  const restart = fixture()
  await restart.controller.request('restart')
  expect(restart.deps.present.mock.calls[0][0]).toMatchObject({ quit: false })
})

it('a system shutdown quits softly without asking and without relaunching', async () => {
  const { deps, controller } = fixture()
  await controller.request('shutdown')
  expect(deps.choose).not.toHaveBeenCalled()
  expect(deps.prepare).toHaveBeenCalledWith('soft-quit', expect.anything())
  expect(deps.exit).toHaveBeenCalledWith('shutdown', [])
})

it('a system shutdown closes an open quit dialog and quits softly', async () => {
  const { deps, controller } = fixture()
  deps.choose.mockImplementation(
    (_sessions, signal) =>
      new Promise((resolve) => signal.addEventListener('abort', () => resolve('cancel')))
  )
  const asking = controller.request()
  await Promise.resolve()
  await controller.request('shutdown')
  await asking
  expect(deps.focus).not.toHaveBeenCalled()
  expect(deps.prepare).toHaveBeenCalledWith('soft-quit', expect.anything())
  expect(deps.exit).toHaveBeenCalledWith('shutdown', [])
})

it('a system shutdown during a soft restart ends it without relaunching and cannot be cancelled', async () => {
  const { deps, controller } = fixture()
  deps.prepare.mockImplementation(async (_soft, hooks) => {
    hooks.waitTurns(TURN_GRACE_MS)
    await new Promise((resolve) => hooks.skipTurns.addEventListener('abort', resolve))
    hooks.cancel.throwIfAborted()
  })
  const restarting = controller.request('restart')
  await Promise.resolve()
  await controller.request('shutdown')
  controller.cancel()
  controller.restartNow()
  await restarting
  expect(deps.prepare).toHaveBeenCalledOnce()
  expect(deps.prepare).toHaveBeenCalledWith('restart', expect.anything())
  expect(deps.recordQuit).toHaveBeenCalledOnce()
  expect(deps.recordQuit.mock.invocationCallOrder[0]).toBeLessThan(
    deps.stop.mock.invocationCallOrder[0]
  )
  expect(deps.present).toHaveBeenCalledWith(expect.objectContaining({ quit: true }))
  expect(deps.exit).toHaveBeenCalledWith('shutdown', [])
})

it('a failed shutdown quit leaves later quits and restarts working as usual', async () => {
  const { deps, controller } = fixture()
  deps.prepare.mockRejectedValueOnce(new Error('disk full'))
  await controller.request('shutdown')
  expect(deps.report).toHaveBeenCalledOnce()
  expect(deps.exit).not.toHaveBeenCalled()
  await controller.request()
  expect(deps.exit).not.toHaveBeenCalled()
  await controller.request('restart')
  expect(deps.recordQuit).not.toHaveBeenCalled()
  expect(deps.exit).toHaveBeenCalledWith('relaunch', [])
})

it('quits without a dialog when nothing runs; explicit restart still relaunches', async () => {
  const { deps, controller } = fixture(false)
  await controller.request()
  expect(deps.choose).not.toHaveBeenCalled()
  expect(deps.exit).toHaveBeenLastCalledWith('quit', [])
  await controller.request('restart')
  expect(deps.exit).toHaveBeenLastCalledWith('relaunch', [])
})

it('runs the steps in order and checks each one off in the progress window', async () => {
  const { deps, controller } = fixture()
  deps.prepare.mockImplementation(async (_soft, hooks) => {
    hooks.waitTurns(TURN_GRACE_MS)
    hooks.stopBackground()
  })
  await controller.request('restart')
  const seen = deps.present.mock.calls.map(([progress]) => states(progress))
  expect(seen).toEqual([
    'pending pending pending pending',
    'running pending pending pending',
    'done pending pending pending',
    'done running pending pending',
    'done done pending pending',
    'done done running pending',
    'done done done pending',
    'done done done running',
    'closed'
  ])
  const waiting = deps.present.mock.calls[1][0]
  expect(waiting?.turns?.sessions).toEqual(['Session'])
})

it('lists the sessions and a countdown while waiting for turns, with the two choices', () => {
  const progress: RestartProgress = {
    steps: [
      { id: 'turns', state: 'running' },
      { id: 'background', state: 'pending' },
      { id: 'saving', state: 'pending' },
      { id: 'restarting', state: 'pending' }
    ],
    turns: { sessions: ['One <b>', 'Two'], deadline: 30_000 },
    quit: false
  }
  const body = restartBody(progress, 5000)
  expect(body).toContain(t('restart.turns.many', { count: 2, seconds: 25 }))
  expect(body).toContain('One &#60;b&#62;')
  expect(body).toContain(t('restart.now'))
  expect(body).toContain(t('restart.cancel'))
  const steps = progress.steps.map((step) => ({ ...step, state: 'done' as const }))
  const after = restartBody({ ...progress, steps }, 0)
  expect(after).toContain(t('restart.turnsEnded'))
  expect(after).not.toContain(t('restart.now'))
})

it('names the quit in the progress window of a soft quit', () => {
  const progress: RestartProgress = {
    steps: [
      { id: 'turns', state: 'running' },
      { id: 'restarting', state: 'pending' }
    ],
    turns: { sessions: ['One'], deadline: 0 },
    quit: true
  }
  const body = restartBody(progress, 0)
  expect(body).toContain(t('quit.now'))
  expect(body).toContain(t('restart.quitting'))
  expect(body).not.toContain(t('restart.now'))
  expect(body).not.toContain(t('restart.restarting'))
  expect(restartDocument(false, restartTitle(true), 'mac')).toContain(
    `<title>${t('restart.quitTitle')}</title>`
  )
})

it('draws the restart page in Windows fonts with thin scrollbars only on Windows', () => {
  const windows = restartDocument(false, 't', 'windows')
  expect(windows).toContain('Segoe UI')
  expect(windows).toContain('scrollbar-width:thin')
  expect(restartDocument(false, 't', 'mac')).not.toContain('scrollbar-')
})

it('skips a hung preparation and a hung save at their limits and still restarts', async () => {
  vi.useFakeTimers()
  const { deps, controller } = fixture()
  deps.prepare.mockImplementation(() => new Promise(() => {}))
  deps.stop.mockImplementation(() => new Promise(() => {}))
  const started = Date.now()
  const pending = controller.request('restart')
  await vi.advanceTimersByTimeAsync(PREPARE_LIMIT_MS - 1)
  expect(deps.stop).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(1)
  expect(deps.stop).toHaveBeenCalledOnce()
  await vi.advanceTimersByTimeAsync(SAVE_LIMIT_MS - 1)
  expect(deps.exit).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(1)
  await pending
  expect(deps.exit).toHaveBeenCalledWith('relaunch', [])
  expect(PREPARE_LIMIT_MS + SAVE_LIMIT_MS).toBeLessThanOrEqual(60_000)
  expect(Date.now() - started).toBeLessThanOrEqual(PREPARE_LIMIT_MS + SAVE_LIMIT_MS)
  expect(states(deps.present.mock.calls.at(-2)?.[0] ?? null)).toBe(
    'skipped skipped skipped running'
  )
  expect(vi.getTimerCount()).toBe(0)
})

it('logs the start and duration of every step and every skipped one', async () => {
  vi.useFakeTimers()
  const { deps, controller } = fixture()
  deps.stop.mockImplementation(() => new Promise(() => {}))
  const pending = controller.request('restart')
  await vi.advanceTimersByTimeAsync(SAVE_LIMIT_MS)
  await pending
  expect(deps.log.mock.calls.map(([line]) => line)).toEqual([
    'Restart: preparing started',
    'Restart: preparing finished in 0 ms',
    'Restart: saving started',
    `Restart: saving skipped after ${SAVE_LIMIT_MS} ms`,
    'Restart: restarting started'
  ])
})

it('logs the wait for turns and the background stop as steps of their own', async () => {
  vi.useFakeTimers()
  const { deps, controller } = fixture()
  deps.prepare.mockImplementation(async (_soft, hooks) => {
    hooks.waitTurns(TURN_GRACE_MS)
    await vi.advanceTimersByTimeAsync(2000)
    hooks.stopBackground()
    await vi.advanceTimersByTimeAsync(500)
  })
  await controller.request('restart')
  const lines = deps.log.mock.calls.map(([line]) => line)
  expect(lines).toContain('Restart: turns started')
  expect(lines).toContain('Restart: turns finished in 2000 ms')
  expect(lines).toContain('Restart: background started')
  expect(lines).toContain('Restart: background finished in 500 ms')
})

it('logs a cancel as a cancel and hands the problems of saving to the exit', async () => {
  const { deps, controller } = fixture()
  deps.prepare.mockRejectedValueOnce(new RestartCancelled())
  await controller.request('restart')
  expect(deps.log).toHaveBeenLastCalledWith(
    expect.stringMatching(/^Restart: preparing cancelled after \d+ ms$/)
  )
  const problem = { message: 'not saved' }
  deps.stop.mockResolvedValue([problem])
  await controller.request('restart')
  expect(deps.exit).toHaveBeenCalledWith('relaunch', [problem])
})

it('maps the links of the progress window to its two actions', () => {
  const progress: RestartProgress = {
    steps: [{ id: 'turns', state: 'running' }],
    turns: { sessions: ['One'], deadline: 0 },
    quit: false
  }
  const body = restartBody(progress, 0)
  const links = [...body.matchAll(/href="([^"]+)"/g)].map(([, url]) => restartAction(url))
  expect(links).toEqual(['cancel', 'restartNow'])
  expect(restartAction('https://example.com')).toBeNull()
  const skipped = restartBody({ ...progress, steps: [{ id: 'saving', state: 'skipped' }] }, 0)
  expect(skipped).toContain(t('restart.skipped', { step: t('restart.saving') }))
})

it('a bounded step passes its result and failure through and clears its timer', async () => {
  vi.useFakeTimers()
  const log = vi.fn()
  await expect(bounded('a', 1000, async () => 7, log)).resolves.toBe(7)
  await expect(
    bounded(
      'b',
      1000,
      async () => {
        throw new Error('broken')
      },
      log
    )
  ).rejects.toThrow('broken')
  expect(log).toHaveBeenLastCalledWith('b failed after 0 ms')
  expect(vi.getTimerCount()).toBe(0)
})

it('a second request brings the window forward and does not start a second restart', async () => {
  const { deps, controller } = fixture()
  const gate = Promise.withResolvers<void>()
  deps.prepare.mockImplementation(() => gate.promise)
  const pending = controller.request('restart')
  await Promise.resolve()
  await controller.request('restart')
  await controller.request()
  expect(deps.focus).toHaveBeenCalledTimes(2)
  expect(deps.prepare).toHaveBeenCalledOnce()
  gate.resolve()
  await pending
  expect(deps.exit).toHaveBeenCalledOnce()
})

it('restart now ends the wait for turns', async () => {
  const { deps, controller } = fixture()
  deps.prepare.mockImplementation(async (_soft, hooks) => {
    hooks.waitTurns(TURN_GRACE_MS)
    await new Promise((resolve) => hooks.skipTurns.addEventListener('abort', resolve))
  })
  const pending = controller.request('restart')
  await Promise.resolve()
  expect(deps.exit).not.toHaveBeenCalled()
  controller.restartNow()
  await pending
  expect(deps.exit).toHaveBeenCalledWith('relaunch', [])
})

it('cancel during the wait for turns leaves everything as it was', async () => {
  const { deps, controller } = fixture()
  deps.prepare.mockImplementation(async (_soft, hooks) => {
    hooks.waitTurns(TURN_GRACE_MS)
    await new Promise((resolve) => hooks.cancel.addEventListener('abort', resolve))
    hooks.cancel.throwIfAborted()
  })
  const pending = controller.request('restart')
  await Promise.resolve()
  controller.cancel()
  await pending
  expect(deps.stop).not.toHaveBeenCalled()
  expect(deps.exit).not.toHaveBeenCalled()
  expect(deps.report).not.toHaveBeenCalled()
  expect(deps.present).toHaveBeenLastCalledWith(null)
  deps.prepare.mockImplementation(async () => {})
  await controller.request('restart')
  expect(deps.exit).toHaveBeenCalledOnce()
})

it('cancel is ignored once the wait for turns is over', async () => {
  const { deps, controller } = fixture()
  const gate = Promise.withResolvers<void>()
  deps.prepare.mockImplementation(async (_soft, hooks) => {
    hooks.waitTurns(TURN_GRACE_MS)
    hooks.stopBackground()
    await gate.promise
  })
  const pending = controller.request('restart')
  await Promise.resolve()
  controller.cancel()
  gate.resolve()
  await pending
  expect(deps.exit).toHaveBeenCalledWith('relaunch', [])
})

it('reports a persistence failure without exiting', async () => {
  const { deps, controller } = fixture(true, 'soft-quit')
  deps.prepare.mockRejectedValue(new Error('disk full'))
  await controller.request()
  expect(deps.exit).not.toHaveBeenCalled()
  expect(deps.report).toHaveBeenCalledWith(new Error('disk full'))
})

it('routes the app-menu restart to the same action and preserves native quit', () => {
  const restart = vi.fn()
  const goBack = vi.fn()
  const menu = appMenuTemplate(
    {
      softRestart: restart,
      goBack,
      safeReload: vi.fn(),
      openSettings: vi.fn(),
      openChangelog: vi.fn(),
      exportDiagnostics: vi.fn(),
      close: vi.fn(),
      resetChatTextSize: vi.fn()
    },
    'mac'
  )
  const items = menu[0].submenu
  if (!Array.isArray(items)) throw new Error('Missing app menu')
  const action = items.find((item) => item.id === 'soft-restart')
  expect(action?.label).toBe(t('quit.restart'))
  if (!action?.click) throw new Error('Missing restart')
  Reflect.apply(action.click, undefined, [])
  expect(restart).toHaveBeenCalledOnce()
  expect(items.some((item) => item.role === 'quit')).toBe(true)
  const back = items.find((item) => item.id === 'go-back')
  expect(back?.label).toBe('Go back to the previous version…')
  if (!back?.click) throw new Error('Missing go back')
  Reflect.apply(back.click, undefined, [])
  expect(goBack).toHaveBeenCalledOnce()
  const unpackaged = appMenuTemplate(
    {
      softRestart: restart,
      goBack: null,
      safeReload: vi.fn(),
      openSettings: vi.fn(),
      openChangelog: vi.fn(),
      exportDiagnostics: vi.fn(),
      close: vi.fn(),
      resetChatTextSize: vi.fn()
    },
    'mac'
  )[0].submenu
  if (!Array.isArray(unpackaged)) throw new Error('Missing app menu')
  expect(unpackaged.some((item) => item.id === 'go-back')).toBe(false)
})

it('keeps restart, quit and stopped-work agent text free of accounts, switches and limits', () => {
  expect(
    [
      t('prompts.restartNotice'),
      t('prompts.quitNotice'),
      t('prompts.continue'),
      t('prompts.stoppedWork', { tasks: 'npm run watch' }),
      t('prompts.restartStoppedWork', { tasks: 'npm run watch' }),
      t('prompts.quitStoppedWork', { tasks: 'npm run watch' })
    ].join(' ')
  ).not.toMatch(/account|switch|limit/i)
})
