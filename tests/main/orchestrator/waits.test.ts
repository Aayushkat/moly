import {
  CODEX_RUN,
  FABLE_RUN,
  OPUS_RUN,
  SONNET_RUN
} from '../../../src/shared/orchestrator/builders'
import { existsSync } from 'node:fs'
import { rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { builderPrompt } from '../../../src/main/orchestrator/flow'
import { parsePayload } from '../../../src/main/ipc-payload'
import type { GoalSource, OrchestratorState } from '../../../src/shared/orchestrator/state'
import { byId } from '../../../src/shared/by-id'
import type { Task, TurnEnd } from '../../../src/shared/types'
import { t } from '../../../src/renderer/src/strings/t'
import { dayOf } from '../../../src/shared/day'
import { runGit } from '../../fixtures/git'
import { sessionOf } from '../../fixtures/session'
import { PROCESS_STATE_TIMEOUT_MS } from '../../fixtures/timeouts.mts'
import {
  answerQuestion,
  archiveSession,
  builder,
  builderCommits,
  builtTasks,
  cancel,
  commitPackage,
  created,
  draft,
  dropLimitWait,
  env,
  exhausted,
  GIT_STEP,
  goal,
  goals,
  heavyWork,
  machine,
  machineHolds,
  notice,
  orchestrators,
  OWN_TESTS,
  plannerOf,
  planWaiting,
  promptsTo,
  quit,
  readyTask,
  restart,
  repo,
  reported,
  resumeQuitWork,
  sendPrompt,
  sessionsCreated,
  state,
  stopAdapters,
  summary,
  task,
  tests,
  turn,
  withWorkHarness,
  withHome,
  work,
  worktree
} from './work-harness'

withWorkHarness()

describe('a lost connection', () => {
  const lost = (patch: Partial<TurnEnd> = {}): TurnEnd =>
    turn({
      error: new Error("Can't reach the API server (ENOTFOUND)"),
      stopReason: null,
      ...patch
    })

  it('makes the task wait for the connection, keeping its slot, and tries once more when it is back', async () => {
    await goal()
    sendPrompt.mockClear()
    await work.onTurnEnd(lost())
    expect(task().status).toBe('waits-connection')
    expect(reported).toEqual([])
    expect(sendPrompt).not.toHaveBeenCalled()
    await work.connectionBack(['p'])
    expect(task().status).toBe('running')
    expect(sendPrompt).toHaveBeenCalledTimes(1)
    expect(sendPrompt).toHaveBeenCalledWith('builder', t('orchestrator.agent.carryOn'))
    await work.connectionBack(['p'])
    expect(sendPrompt).toHaveBeenCalledTimes(1)
  })

  it('resets the automatic tries when the author tries it, not when the connection is back', async () => {
    await goal()
    const marks = (): unknown[] =>
      orchestrators
        .get('p')
        .log.filter((event) => event.type === 'task-retried')
        .map((event) => ('byAuthor' in event ? event.byAuthor : undefined))
    await work.onTurnEnd(lost())
    await work.connectionBack(['p'])
    await work.onTurnEnd(lost())
    await work.retry('p', task().id, true)
    expect(marks()).toEqual([undefined, true])
  })

  it('makes the task stuck on any other failure', async () => {
    await goal()
    await work.onTurnEnd(lost({ error: new Error('boom') }))
    expect(task()).toMatchObject({ status: 'stuck', stop: { kind: 'other' } })
  })

  it('records a turn that ran out of its limit as a limit stop, tried again once the limit resets', async () => {
    await goal()
    exhausted.set('default:codex', Date.now() + 60 * 60_000)
    await work.onTurnEnd(
      lost({ error: { message: 'limit', data: { codexErrorInfo: 'usageLimitExceeded' } } })
    )
    await work.checkSources(['p'])
    expect(task()).toMatchObject({ status: 'stuck', stop: { kind: 'limit' } })
    exhausted.delete('default:codex')
    await work.checkSources(['p'])
    expect(task()).toMatchObject({ status: 'running', lastAutoTry: { cause: 'cleared' } })
  })

  it('only takes the task back when its builder is at work again by itself', async () => {
    await goal()
    sendPrompt.mockClear()
    await work.onTurnEnd(lost())
    builder().status = 'running'
    await work.connectionBack(['p'])
    expect(task().status).toBe('running')
    expect(sendPrompt).not.toHaveBeenCalled()
  })

  it('can be tried by hand or put aside while it waits', async () => {
    await goal()
    sendPrompt.mockClear()
    await work.onTurnEnd(lost())
    await work.retry('p', task().id, true)
    expect(task().status).toBe('running')
    await work.onTurnEnd(lost())
    await work.putAside('p', task().id)
    expect(task().status).toBe('put-aside')
  })

  it('makes a checking task wait when its checker loses the connection', async () => {
    orchestrators.dispatch('p', {
      type: 'settings-changed',
      at: new Date().toISOString(),
      settings: { taskChecks: 'Build flow' }
    })
    await goal()
    builder().skillFlow = { name: 'Build flow', skills: ['alpha', 'beta'], fresh: {} }
    await commitPackage(worktree(), { scripts: { test: 'x' } })
    await work.onTurnEnd(turn())
    await work.onTurnEnd(lost({ sessionId: 'checker-alpha' }))
    expect(task()).toMatchObject({ step: 'checking', status: 'waits-connection' })
  })
})

describe('a builder whose agent has no account free', () => {
  const RESET = Date.parse('2026-11-17T15:00:00.000Z')
  const switched = (): unknown[] =>
    orchestrators.get('p').log.filter(({ type }) => type === 'task-builder-switched')
  const inWorktree = (): typeof sessionsCreated =>
    sessionsCreated.filter(({ taskId }) => taskId === 'moly-task')
  // Nothing about accounts, limits or the switch reaches the builder.
  const toldNothingOfLimits = (prompt: unknown): void =>
    expect(prompt).not.toMatch(/limit|account|codex|reset|credit|frozen|switch/i)

  async function heldByLimit(): Promise<void> {
    await goal('Add hello\n\nPrint it once.')
    builder().pausedUntil = new Date(RESET).toISOString()
    await work.onTurnEnd(turn({ error: 'You have hit your limit' }))
    expect(task().status).toBe('waits-until')
  }

  it('gives the task to Opus at once when Codex is at its limit, and tells the builder only its task', async () => {
    exhausted.set('default:codex', RESET)
    await goal('Add hello\n\nPrint it once.')
    expect(created.map(({ input, options }) => [input.agent, options.model])).toEqual([
      ['claude', 'opus']
    ])
    expect(task()).toMatchObject({ builder: OPUS_RUN, step: 'building', status: 'running' })
    expect(switched()).toMatchObject([{ taskId: task().id, from: CODEX_RUN, to: OPUS_RUN }])
    const prompt = builderPrompt(
      { text: 'Add hello\n\nPrint it once.', source: { kind: 'words' } },
      task(),
      [OWN_TESTS],
      { ready: false, linkedInstall: null }
    )
    expect(promptsTo('builder')).toEqual([['builder', prompt]])
    toldNothingOfLimits(prompt)
  })

  it('moves a task waiting for Codex to Opus at the next check, in the same worktree', async () => {
    await heldByLimit()
    exhausted.set('default:codex', RESET)
    sendPrompt.mockClear()
    await work.checkSources(['p'])
    expect(archiveSession).toHaveBeenCalledWith('builder')
    expect(inWorktree().map(({ agent, options }) => [agent, options.model])).toEqual([
      ['claude', 'opus']
    ])
    const opus = byId(state.tasks, 'moly-task', 'task').builderSessionId ?? ''
    expect(byId(state.sessions, opus, 'session')).toMatchObject({
      taskId: 'moly-task',
      agent: 'claude'
    })
    expect(task()).toMatchObject({
      builder: OPUS_RUN,
      molyTaskId: 'moly-task',
      step: 'building',
      status: 'running',
      waitsUntil: null
    })
    expect(switched()).toMatchObject([{ from: CODEX_RUN, to: OPUS_RUN }])
    const prompt = builderPrompt(
      { text: 'Add hello\n\nPrint it once.', source: { kind: 'words' } },
      task(),
      [OWN_TESTS],
      { ready: false, linkedInstall: null }
    )
    expect(sendPrompt.mock.calls).toEqual([[opus, prompt]])
    toldNothingOfLimits(prompt)

    await work.checkSources(['p'])
    expect(archiveSession).toHaveBeenCalledTimes(1)
    expect(inWorktree()).toHaveLength(1)
  })

  it('goes on with Opus at once when a task put aside kept a Codex builder', async () => {
    await goal('Add hello\n\nPrint it once.')
    await work.putAside('p', task().id)
    exhausted.set('default:codex', RESET)
    sendPrompt.mockClear()
    await work.resume('p', task().id)
    expect(archiveSession).toHaveBeenCalledWith('builder')
    expect(inWorktree().map(({ agent, options }) => [agent, options.model])).toEqual([
      ['claude', 'opus']
    ])
    const opus = byId(state.tasks, 'moly-task', 'task').builderSessionId ?? ''
    expect(task()).toMatchObject({
      builder: OPUS_RUN,
      molyTaskId: 'moly-task',
      step: 'building',
      status: 'running'
    })
    expect(switched()).toMatchObject([{ from: CODEX_RUN, to: OPUS_RUN }])
    const prompt = builderPrompt(
      { text: 'Add hello\n\nPrint it once.', source: { kind: 'words' } },
      task(),
      [OWN_TESTS],
      { ready: false, linkedInstall: null }
    )
    expect(sendPrompt.mock.calls).toEqual([[opus, prompt]])
    toldNothingOfLimits(prompt)
  })

  it('takes the nearest stronger level when the planner’s agent has no free account either', async () => {
    orchestrators.dispatch('p', {
      type: 'settings-changed',
      at: new Date().toISOString(),
      settings: {
        whoBuilds: {
          levels: [
            { ...CODEX_RUN, upTo: 5 },
            { ...SONNET_RUN, upTo: 10 }
          ],
          planner: CODEX_RUN
        }
      }
    })
    exhausted.set('default:codex', RESET)
    await goal()
    expect(task()).toMatchObject({ builder: SONNET_RUN, step: 'building', status: 'running' })
    expect(switched()).toMatchObject([{ from: CODEX_RUN, to: SONNET_RUN }])
  })

  it('leaves the task waiting for its reset when Claude has no free account either', async () => {
    exhausted.set('default:codex', RESET).set('default:claude', RESET)
    await goal()
    expect(created[0].input.agent).toBe('codex')
    builder().pausedUntil = new Date(RESET).toISOString()
    await work.onTurnEnd(turn({ error: 'You have hit your limit' }))
    await work.checkSources(['p'])
    expect(task()).toMatchObject({ builder: CODEX_RUN, status: 'waits-until' })
    expect(archiveSession).not.toHaveBeenCalled()
    expect(inWorktree()).toEqual([])
    expect(switched()).toEqual([])
  })

  it('keeps the held builder and logs no switch when the take-over cannot start Opus', async () => {
    await heldByLimit()
    exhausted.set('default:codex', RESET)
    orchestrators.dispatch('p', {
      type: 'settings-changed',
      at: new Date().toISOString(),
      settings: { taskChecks: 'Gone' }
    })
    await work.checkSources(['p'])
    expect(archiveSession).not.toHaveBeenCalled()
    expect(inWorktree()).toEqual([])
    expect(task().builder).toEqual(CODEX_RUN)
    expect(switched()).toEqual([])
  })

  it('leaves a waiting task waiting while the day limit is spent', async () => {
    await heldByLimit()
    builder().cost = { usd: 5, reported: 5, day: dayOf(new Date()), todayUsd: 5 }
    exhausted.set('default:codex', RESET)
    await work.setLimits('p', { goalLimitUsd: null, dayLimitUsd: 5 })
    expect(task()).toMatchObject({ builder: CODEX_RUN, status: 'waits-until' })
    expect(archiveSession).not.toHaveBeenCalled()
  })

  describe('a task fixing failed e2e tests', () => {
    const RED_E2E: GoalSource = {
      kind: 'full-run',
      failure: { step: 'e2e', script: 'e2e', tests: [] }
    }
    const fixGoal = (): Promise<void> => goal('Add hello', { source: RED_E2E })

    it('goes to Fable over its Codex level and logs why', async () => {
      await fixGoal()
      expect(created.map(({ input, options }) => [input.agent, options.model])).toEqual([
        ['claude', 'fable']
      ])
      expect(switched()).toMatchObject([{ from: CODEX_RUN, to: FABLE_RUN, runsE2e: true }])
    })

    // Switching back as Claude's account frees and fills would hand the worktree to and fro.
    it('stays with the builder that took over at Claude’s limit when Claude frees again', async () => {
      await fixGoal()
      exhausted.set('default:claude', RESET)
      builder().pausedUntil = new Date(RESET).toISOString()
      await work.onTurnEnd(turn({ error: 'You have hit your limit' }))
      await work.checkSources(['p'])
      expect(task()).toMatchObject({ builder: CODEX_RUN, status: 'running' })

      exhausted.delete('default:claude')
      await work.checkSources(['p'])
      expect(task().builder).toEqual(CODEX_RUN)
      expect(switched()).toMatchObject([{ to: FABLE_RUN }, { to: CODEX_RUN }])
    })
  })

  it('keeps the switch, told once, and its builder through a retry, a restart and a resume', async () => {
    exhausted.set('default:codex', RESET)
    await goal()
    await work.onTurnEnd(turn({ error: new Error('crash'), stopReason: null }))
    await work.retry('p', task().id)
    await restart()
    await work.reconcileAll(['p'])
    await work.putAside('p', task().id)
    await work.resume('p', task().id)
    expect(task()).toMatchObject({ builder: OPUS_RUN, status: 'running' })
    expect(switched()).toMatchObject([{ from: CODEX_RUN, to: OPUS_RUN }])
    expect(reported).toEqual([])
  })
})

it('keeps building while a turn is retried and is stuck when it fails', async () => {
  await goal()
  work.onTurnEnd(turn({ retrying: true, error: new Error('cut') }))
  expect(task().status).toBe('running')
  work.onTurnEnd(turn({ sessionId: 'someone-else' }))
  expect(task().status).toBe('running')
  work.onTurnEnd(turn({ error: new Error('crash'), stopReason: null }))
  expect(task()).toMatchObject({ step: 'building', status: 'stuck' })
})

it("keeps building when another session in the task's worktree ends its turn", async () => {
  await goal()
  state.sessions.push(sessionOf('second', { taskId: 'moly-task' }))
  work.onTurnEnd(turn({ sessionId: 'second' }))
  work.onTurnEnd(turn({ sessionId: 'second', error: new Error('cancelled'), stopReason: null }))
  expect(task()).toMatchObject({ step: 'building', status: 'running' })
})

it('reconciling continues a builder that is not running, and leaves a running one alone', async () => {
  await goal()
  builder().status = 'running'
  await work.reconcile('p')
  expect(promptsTo('builder')).toHaveLength(1)

  builder().status = 'idle'
  await work.reconcile('p')
  expect(sendPrompt).toHaveBeenLastCalledWith('builder', t('orchestrator.agent.carryOn'))
  expect(task()).toMatchObject({ step: 'building', status: 'running' })
  expect(orchestrators.get('p').log.at(-1)).toMatchObject({ type: 'task-found-builder-stopped' })
})

it('reconciling resumes a builder that a quit held, and makes the task stuck when it cannot continue', async () => {
  await goal()
  builder().quitWork = []
  await work.reconcile('p')
  expect(resumeQuitWork).toHaveBeenCalledWith('builder')

  sendPrompt.mockRejectedValueOnce(new Error('Session is gone\n    at sendPrompt'))
  builder().quitWork = undefined
  await work.reconcile('p')
  expect(task()).toMatchObject({
    status: 'stuck',
    stuckReason: 'Session is gone',
    stop: { kind: 'other' }
  })
  expect(reported).toEqual([
    t('orchestrator.continueFailed', {
      title: 'Add hello',
      message: 'Session is gone\n    at sendPrompt'
    })
  ])
})

describe('a carry-on refused because Moly Lab is quitting', () => {
  const refuse = (leave: () => void): void => {
    sendPrompt.mockImplementationOnce(async () => {
      leave()
      throw new Error(t('errors.quitting'))
    })
  }

  it('leaves the task working when the sessions are told to quit first', async () => {
    await goal()
    refuse(() => quit.abort())
    await work.reconcile('p')
    expect(task()).toMatchObject({ step: 'building', status: 'running' })
    expect(reported).toEqual([])
  })

  it('leaves the task working when the orchestrator is disposed first', async () => {
    await goal()
    // Disposing waits for the turn the prompt is sent in, so it is awaited after that turn.
    let disposed: Promise<void> | undefined
    refuse(() => {
      disposed = work.dispose()
    })
    await work.reconcile('p')
    await disposed
    expect(task()).toMatchObject({ step: 'building', status: 'running' })
    expect(reported).toEqual([])
  })

  it('leaves a task whose builder was not told its task started', async () => {
    withHome()
    await work.addGoal('p', { text: 'Add hello' })
    refuse(() => quit.abort())
    await work.submitPlan('p', plannerOf(), [draft('Add hello')], summary())
    expect(sendPrompt).toHaveBeenCalledTimes(2)
    expect(task()).toMatchObject({ step: 'building', status: 'running' })
    expect(reported).toEqual([])
  })

  it('leaves a task the author retries working', async () => {
    await goal()
    orchestrators.dispatch('p', {
      type: 'task-stuck',
      kind: 'other',
      taskId: task().id,
      at: new Date().toISOString()
    })
    refuse(() => quit.abort())
    await work.retry('p', task().id)
    expect(task()).toMatchObject({ step: 'building', status: 'running' })
    expect(reported).toEqual([])
  })
})

describe('the author commands', () => {
  const carryOn = t('orchestrator.agent.carryOn')
  const stateOf = (): string => {
    const { step, status } = task()
    return `${step}/${status}`
  }

  it("put aside ends the builder's wait for a limit reset", async () => {
    await goal()
    await work.putAside('p', task().id)
    expect(dropLimitWait).toHaveBeenCalledWith('builder')
  })

  it('put aside stops the builder, keeps the task at its step through the cancelled turn, and resume carries on', async () => {
    await goal()
    await work.putAside('p', task().id)
    expect(cancel).toHaveBeenCalledWith('builder')
    work.onTurnEnd(turn({ stopReason: 'cancelled' }))
    expect(stateOf()).toBe('building/put-aside')
    expect(task().putAside).toBe('author')
    expect(existsSync(worktree())).toBe(true)

    sendPrompt.mockClear()
    await work.resume('p', task().id)
    expect(stateOf()).toBe('building/running')
    expect(task().putAside).toBeUndefined()
    expect(sendPrompt).toHaveBeenCalledWith('builder', carryOn)
    expect(created).toHaveLength(1)
  })

  it('a task put aside between the turn end and the tests stays so and runs no tests', async () => {
    await goal()
    await commitPackage(worktree(), { scripts: { test: 'vitest' } })
    work.onTurnEnd(turn())
    await work.putAside('p', task().id)
    await work.dispose()
    expect(stateOf()).toBe('building/put-aside')
    expect(tests.commands).toEqual([])
    expect(notice).not.toHaveBeenCalled()
  })

  it('a goal held between the turn end and the tests stays held through the cancelled turn and runs no tests', async () => {
    await goal()
    await commitPackage(worktree(), { scripts: { test: 'vitest' } })
    work.onTurnEnd(turn())
    await work.holdGoal('p', task().goalId)
    work.onTurnEnd(turn({ stopReason: 'cancelled' }))
    await work.dispose()
    expect(stateOf()).toBe('building/put-aside')
    expect(task().putAside).toBe('held')
    expect(tests.commands).toEqual([])
  })

  it('refuse a change the task cannot take and leave it as it was', async () => {
    await readyTask()
    await expect(work.resume('p', task().id)).rejects.toThrow(
      t('orchestrator.agent.refused.resume', {
        title: 'Add hello',
        state: t('orchestrator.agent.state.ready', {
          reason: t('orchestrator.agent.authorWaits.untested')
        })
      })
    )
    expect(stateOf()).toBe('ready/idle')
    await work.putAside('p', task().id)
    await expect(work.putAside('p', task().id)).rejects.toThrow(
      t('orchestrator.agent.refused.putAside', {
        title: 'Add hello',
        state: t('orchestrator.agent.state.putAside', { step: 'ready' })
      })
    )
    expect(cancel).not.toHaveBeenCalled()
  })

  it('delete removes a put-aside task with its worktree, uncommitted files and branch', async () => {
    await goal()
    await writeFile(join(worktree(), 'draft.txt'), 'not committed\n')
    await work.putAside('p', task().id)
    await work.deleteTask('p', task().id)
    expect(orchestrators.get('p').tasks).toEqual([])
    expect(existsSync(worktree())).toBe(false)
    expect(await runGit(env, repo, 'branch', '--list', 'add-hello')).toBe('')
    expect(builtTasks()).toEqual([])
  })

  it('delete refuses a task that is not put aside and leaves it alone', async () => {
    await goal()
    await expect(work.deleteTask('p', task().id)).rejects.toThrow('cannot be deleted')
    expect(existsSync(worktree())).toBe(true)
  })

  it('a task whose worktree cannot be removed stays put aside with the reason, and deletes once it can', async () => {
    await goal()
    await work.putAside('p', task().id)
    stopAdapters.mockRejectedValueOnce(new Error('adapter stuck'))
    await expect(work.deleteTask('p', task().id)).rejects.toThrow(
      t('orchestrator.discardFailed', { title: 'Add hello', message: 'adapter stuck' })
    )
    expect(stateOf()).toBe('building/put-aside')
    expect(existsSync(worktree())).toBe(true)

    await rm(worktree(), { recursive: true })
    await work.deleteTask('p', task().id)
    expect(orchestrators.get('p').tasks).toEqual([])
    expect(await runGit(env, repo, 'branch', '--list', 'add-hello')).toBe('')
  })

  it('clear all keeps tasks Moly put aside until the author decides', async () => {
    await goal('First')
    await goal('Second')
    await planWaiting()
    const [first, second] = orchestrators.get('p').tasks
    await work.putAside('p', first.id)
    await work.putAside('p', second.id)
    orchestrators.dispatch('p', {
      type: 'task-put-aside',
      taskId: second.id,
      reason: 'restart-checks',
      at: new Date().toISOString()
    })
    await work.clearPutAside('p')
    expect(orchestrators.get('p').tasks.map(({ id }) => id)).toEqual([second.id])
    expect(builtTasks().map(({ id }) => id)).toContain(second.molyTaskId)
    await work.deleteTask('p', second.id)
    expect(orchestrators.get('p').tasks).toEqual([])
  })

  it('clear all deletes every put-aside task it can, keeps the rest, and names the one that failed', async () => {
    await goal('First')
    await goal('Second')
    await planWaiting()
    const [first, second] = orchestrators.get('p').tasks
    await work.putAside('p', first.id)
    await work.putAside('p', second.id)
    stopAdapters.mockRejectedValueOnce(new Error('adapter stuck'))
    await expect(work.clearPutAside('p')).rejects.toThrow(
      t('orchestrator.discardFailed', { title: first.title, message: 'adapter stuck' })
    )
    expect(orchestrators.get('p').tasks.map(({ id }) => id)).toEqual([first.id])
    expect(task().status).toBe('put-aside')
    await work.clearPutAside('p')
    expect(orchestrators.get('p').tasks).toEqual([])
  })

  it('deleting the forgotten tasks removes only those still due and keeping them is remembered', async () => {
    await goal('First')
    await goal('Second')
    await goal('Third')
    await planWaiting()
    const [old, young, moly] = orchestrators.get('p').tasks
    const putAsideAt = (taskId: string, days: number, reason?: 'restart-checks'): void => {
      orchestrators.dispatch('p', {
        type: 'task-put-aside',
        taskId,
        ...(reason ? { reason } : {}),
        at: new Date(Date.now() - days * 86_400_000).toISOString()
      })
    }
    putAsideAt(old.id, 3)
    putAsideAt(young.id, 1)
    putAsideAt(moly.id, 3, 'restart-checks')
    await work.deleteForgottenAside('p', [old.id, young.id, moly.id])
    expect(orchestrators.get('p').tasks.map(({ id }) => id)).toEqual([young.id, moly.id])
    work.keepAside('p')
    expect(orchestrators.get('p').asideKeptAt).not.toBeNull()
  })

  it('deleting the forgotten tasks reports a failure and still deletes the others', async () => {
    await goal('First')
    await goal('Second')
    await planWaiting()
    const [first, second] = orchestrators.get('p').tasks
    for (const { id } of [first, second])
      orchestrators.dispatch('p', {
        type: 'task-put-aside',
        taskId: id,
        at: new Date(Date.now() - 3 * 86_400_000).toISOString()
      })
    stopAdapters.mockRejectedValueOnce(new Error('adapter stuck'))
    await expect(work.deleteForgottenAside('p', [first.id, second.id])).rejects.toThrow(
      t('orchestrator.discardFailed', { title: first.title, message: 'adapter stuck' })
    )
    expect(orchestrators.get('p').tasks.map(({ id }) => id)).toEqual([first.id])
  })

  describe('leftovers', () => {
    const molyTaskOf = (title: string): Task => {
      const found = orchestrators.get('p').tasks.find((entry) => entry.title === title)
      return byId(state.tasks, found?.molyTaskId ?? '', 'task')
    }
    const titles = (): string[] => orchestrators.get('p').tasks.map(({ title }) => title)
    const mergedInMain = (key: string): Promise<string> =>
      runGit(env, repo, 'commit', '--allow-empty', '-m', `Merge branch '${key}-again'`)

    it(
      'a put-aside task with nothing of its own goes with its worktree once its work is in main; one with commits or changes stays',
      async () => {
        await goal('W300 · Empty')
        await goal('W301 · Worked')
        await goal('W302 · Edited')
        await planWaiting()
        const empty = molyTaskOf('W300 · Empty')
        const worked = molyTaskOf('W301 · Worked')
        await writeFile(join(worked.worktreePath, 'work.txt'), 'work\n')
        await runGit(env, worked.worktreePath, 'add', 'work.txt')
        await runGit(env, worked.worktreePath, 'commit', '-m', 'Work')
        await writeFile(join(molyTaskOf('W302 · Edited').worktreePath, 'draft.txt'), 'draft\n')
        for (const { id } of orchestrators.get('p').tasks) await work.putAside('p', id)
        // The stall watcher's put-aside goes the same way.
        orchestrators.dispatch('p', {
          type: 'task-put-aside',
          taskId: orchestrators.get('p').tasks[0].id,
          reason: 'restart-checks',
          at: new Date().toISOString()
        })
        for (const key of ['w300', 'w301', 'w302']) await mergedInMain(key)

        await work.checkSources(['p'])

        expect(titles()).toEqual(['W301 · Worked', 'W302 · Edited'])
        expect(existsSync(empty.worktreePath)).toBe(false)
        expect(await runGit(env, repo, 'branch', '--list', empty.branch)).toBe('')
        expect(
          orchestrators.get('p').log.find(({ type }) => type === 'leftovers-removed')
        ).toMatchObject({
          reason: 'in-main',
          tasks: [{ title: 'W300 · Empty' }]
        })
      },
      PROCESS_STATE_TIMEOUT_MS
    )

    it('a leftover whose branch is gone is kept', async () => {
      await goal('W300 · Empty')
      const empty = molyTaskOf('W300 · Empty')
      await work.putAside('p', task().id)
      await rm(empty.worktreePath, { recursive: true })
      await runGit(env, repo, 'worktree', 'prune')
      await runGit(env, repo, 'branch', '-D', empty.branch)
      await mergedInMain('w300')
      await work.checkSources(['p'])
      expect(titles()).toEqual(['W300 · Empty'])
    })

    it('a leftover whose removal fails part way is said, stays put aside and goes at the next pass', async () => {
      await goal('W300 · Empty')
      const { sessionId } = await work.openSession('p')
      const empty = molyTaskOf('W300 · Empty')
      await work.putAside('p', task().id)
      await mergedInMain('w300')
      stopAdapters.mockRejectedValueOnce(new Error('adapter stuck'))
      await work.checkSources(['p'])
      expect(task().status).toBe('put-aside')
      expect(notice).toHaveBeenCalledWith(
        sessionId,
        t('orchestrator.discardFailed', { title: 'W300 · Empty', message: 'adapter stuck' })
      )
      // What a removal stopped after its branch went leaves behind.
      await rm(empty.worktreePath, { recursive: true })
      await runGit(env, repo, 'worktree', 'prune')
      await runGit(env, repo, 'branch', '-D', empty.branch)
      await work.checkSources(['p'])
      expect(titles()).toEqual([])
    })

    it('a leftover whose removal failed is checked again while its worktree is there', async () => {
      await goal('W300 · Empty')
      const empty = molyTaskOf('W300 · Empty')
      await work.putAside('p', task().id)
      await mergedInMain('w300')
      stopAdapters.mockRejectedValueOnce(new Error('adapter stuck'))
      await work.checkSources(['p'])
      await writeFile(join(empty.worktreePath, 'draft.txt'), 'draft\n')
      await work.checkSources(['p'])
      expect(titles()).toEqual(['W300 · Empty'])
      expect(existsSync(empty.worktreePath)).toBe(true)
    })

    it('a leftover whose worktree is on another commit than its branch is kept', async () => {
      await goal('W300 · Empty')
      const empty = molyTaskOf('W300 · Empty')
      await runGit(env, empty.worktreePath, 'checkout', '--detach')
      await runGit(env, empty.worktreePath, 'commit', '--allow-empty', '-m', 'Detached work')
      await work.putAside('p', task().id)
      await mergedInMain('w300')
      await work.checkSources(['p'])
      expect(titles()).toEqual(['W300 · Empty'])
    })
  })

  it('cancelling a goal stops its builder, removes its tasks, worktrees and branches', async () => {
    await goal('Add hello')
    await writeFile(join(worktree(), 'draft.txt'), 'not committed\n')
    const [goalId] = goals().map(({ id }) => id)
    await work.cancelGoal('p', goalId)
    expect(cancel).toHaveBeenCalled()
    expect(goals()).toEqual([])
    expect(orchestrators.get('p').tasks).toEqual([])
    expect(existsSync(worktree())).toBe(false)
    expect(await runGit(env, repo, 'branch', '--list', 'add-hello')).toBe('')
    expect(builtTasks()).toEqual([])
  })

  it('a goal with several tasks that fails part way keeps them all put aside, and a second cancel finishes it', async () => {
    withHome()
    await work.addGoal('p', { text: 'Two tasks' })
    await work.submitPlan('p', plannerOf(), [draft('First'), draft('Second')], summary())
    const [goalId] = goals().map(({ id }) => id)
    stopAdapters.mockRejectedValueOnce(new Error('adapter stuck'))
    await expect(work.cancelGoal('p', goalId)).rejects.toThrow('adapter stuck')
    expect(orchestrators.get('p').tasks.map(({ status }) => status)).toEqual([
      'put-aside',
      'put-aside'
    ])
    await work.cancelGoal('p', goalId)
    expect(orchestrators.get('p').tasks).toEqual([])
  })

  it('a goal whose worktree cannot be removed stays, and cancels once it can', async () => {
    await goal('Add hello')
    const [goalId] = goals().map(({ id }) => id)
    stopAdapters.mockRejectedValueOnce(new Error('adapter stuck'))
    await expect(work.cancelGoal('p', goalId)).rejects.toThrow(
      t('orchestrator.discardFailed', { title: 'Add hello', message: 'adapter stuck' })
    )
    expect(goals()).toHaveLength(1)
    await work.cancelGoal('p', goalId)
    expect(goals()).toEqual([])
  })

  it('a slot freed by putting a task aside starts the next goal, and one put aside while queued waits', async () => {
    orchestrators.dispatch('p', {
      type: 'settings-changed',
      at: new Date().toISOString(),
      settings: { tasksAtOnce: 1 }
    })
    await goal()
    await goal('Add bye')
    await goal('Add later')
    const [first, second, third] = orchestrators.get('p').tasks
    expect(second.status).toBe('queued')
    await work.putAside('p', second.id)
    await work.putAside('p', first.id)
    expect(orchestrators.get('p').tasks.map(({ status }) => status)).toEqual([
      'put-aside',
      'put-aside',
      'running'
    ])
    expect(created.map(({ input }) => input.title)).toEqual(['Add hello', third.title])
  })

  it('resume waits for a free slot when the task works at its step', async () => {
    orchestrators.dispatch('p', {
      type: 'settings-changed',
      at: new Date().toISOString(),
      settings: { tasksAtOnce: 1 }
    })
    await goal()
    await goal('Add bye')
    const [first] = orchestrators.get('p').tasks
    await work.putAside('p', first.id)
    await expect(work.resume('p', first.id)).rejects.toThrow(
      t('orchestrator.agent.refused.noSlot', { title: first.title })
    )
    expect(orchestrators.get('p').tasks[0].status).toBe('put-aside')
  })

  it('more tasks at the same time start the queued ones at once', async () => {
    await work.changeSettings('p', { tasksAtOnce: 1 })
    await goal()
    await goal('Add bye')
    expect(orchestrators.get('p').tasks.map(({ status }) => status)).toEqual(['running', 'queued'])
    await work.changeSettings('p', { tasksAtOnce: 2 })
    expect(created.map(({ input }) => input.title)).toEqual(['Add hello', 'Add bye'])
  })

  it('with Unlimited tasks at once, starts every queued task while the Mac has memory', async () => {
    await work.changeSettings('p', { tasksAtOnce: null })
    await goal()
    await goal('Add bye')
    await goal('Add later')
    expect(orchestrators.get('p').tasks.map(({ status }) => status)).toEqual([
      'running',
      'running',
      'running'
    ])
  })

  it.each([
    ['memory is full', { memoryUsedPct: 97 }, 'memory'],
    ['the Mac is busy', { busyCores: 10 }, 'load']
  ] as const)(
    'starts nothing new while %s, and the queued tasks at the first sample with room',
    async (_, busy, hold) => {
      await work.changeSettings('p', { tasksAtOnce: null })
      Object.assign(machine, busy)
      await goal()
      expect(orchestrators.get('p').tasks.map(({ status }) => status)).toEqual(['queued'])
      expect(machineHolds.at(-1)).toEqual({ projectId: 'p', hold })
      heavyWork.sampled({ ...machine })
      expect(orchestrators.get('p').tasks.map(({ status }) => status)).toEqual(['queued'])
      Object.assign(machine, { load: 0, busyCores: 0, memoryUsedPct: 0 })
      heavyWork.sampled({ load: 0, busyCores: 0, memoryUsedPct: 0 })
      // The hold is lifted after the start loop, a step after the task shows running.
      await vi.waitFor(
        () => {
          expect(orchestrators.get('p').tasks.map(({ status }) => status)).toEqual(['running'])
          expect(machineHolds.at(-1)).toEqual({ projectId: 'p', hold: null })
        },
        { timeout: PROCESS_STATE_TIMEOUT_MS }
      )
    }
  )

  it('starts only as many tasks as measured CPU leaves room for, despite high load average', async () => {
    await work.changeSettings('p', { tasksAtOnce: null })
    machine.load = 30
    machine.busyCores = 8
    await goal()
    await goal('Add bye')
    await goal('Add later')
    expect(orchestrators.get('p').tasks.map(({ status }) => status)).toEqual([
      'running',
      'running',
      'queued'
    ])
    expect(machineHolds.at(-1)).toEqual({ projectId: 'p', hold: 'load' })
  })

  it('a goal from a ticket gives its worktree the ticket and its builder the ticket to read', async () => {
    const ticket = { provider: 'linear' as const, id: 'ENG-7', title: 'Dark theme', url: 'u' }
    await goal('Dark theme', { source: { kind: 'ticket', ticket }, urgent: true })
    expect(created[0].input).toMatchObject({ title: 'Dark theme', ticket })
    expect(sendPrompt).toHaveBeenCalledWith(
      'builder',
      builderPrompt(
        { text: 'Dark theme', source: { kind: 'ticket', ticket } },
        task(),
        [OWN_TESTS, t('orchestrator.agent.builder.e2eUnavailable')],
        { ready: false, linkedInstall: null }
      )
    )
  })
})

describe('spending limits', () => {
  function spend(sessionId: string, usd: number): void {
    const session = state.sessions.find(({ id }) => id === sessionId)
    if (session) session.cost = { usd, reported: usd, day: dayOf(new Date()), todayUsd: usd }
  }
  const status = (index: number): string =>
    `${orchestrators.get('p').tasks[index].step}/${orchestrators.get('p').tasks[index].status}`

  it('starts no new task at the day limit, says so once in the conversation and starts it when raised', async () => {
    await goal('First')
    const { sessionId } = await work.openSession('p')
    spend('builder', 3)
    await work.setLimits('p', { goalLimitUsd: null, dayLimitUsd: 3 })
    await goal('Second')
    await goal('Third')
    expect(status(0)).toBe('building/running')
    expect(status(1)).toBe('planning/queued')
    expect(status(2)).toBe('planning/queued')
    expect(notice.mock.calls).toEqual([[sessionId, t('orchestrator.limits.reachedDay')]])

    await work.setLimits('p', { goalLimitUsd: null, dayLimitUsd: 10 })
    expect(status(1)).toBe('building/running')
    expect(status(2)).toBe('building/running')
  })

  it('says a limit once the conversation exists, and then only what is new', async () => {
    await goal('First')
    spend('builder', 3)
    await work.setLimits('p', { goalLimitUsd: null, dayLimitUsd: 3 })
    await goal('Second')
    expect(notice).not.toHaveBeenCalled()
    const { sessionId } = await work.openSession('p')
    await work.setLimits('p', { goalLimitUsd: null, dayLimitUsd: 3 })
    await work.setLimits('p', { goalLimitUsd: 1, dayLimitUsd: 3 })
    expect(notice.mock.calls).toEqual([[sessionId, t('orchestrator.limits.reachedDay')]])
  })

  it('stops only the goal that spent its limit', async () => {
    await goal('First goal')
    spend('builder', 5)
    await work.setLimits('p', { goalLimitUsd: 5, dayLimitUsd: null })
    await goal('Second goal')
    expect(status(1)).toBe('building/running')
    expect([promptsTo('builder'), promptsTo('builder-2')].map(({ length }) => length)).toEqual([
      1, 1
    ])
  })

  it('lets a running step finish when the limit is reached', async () => {
    await goal('First')
    await work.setLimits('p', { goalLimitUsd: null, dayLimitUsd: 1 })
    spend('builder', 2)
    await builderCommits()
    work.onTurnEnd(turn())
    await vi.waitFor(() => expect(task().step).toBe('ready'), GIT_STEP)
  })

  it('accepts only dollar limits above zero at the IPC boundary', () => {
    const limits = { goalLimitUsd: 5, dayLimitUsd: null }
    expect(parsePayload('setOrchestratorLimits', ['p', limits])).toEqual(['p', limits])
    expect(() =>
      parsePayload('setOrchestratorLimits', ['p', { ...limits, dayLimitUsd: 0 }])
    ).toThrow()
    expect(() => parsePayload('setOrchestratorLimits', ['p', { goalLimitUsd: 5 }])).toThrow()
  })
})

describe('questions and waits', () => {
  const asked = {
    id: 'q1',
    text: 'Include the tool calls?',
    options: ['Only the messages', 'Messages and tool calls'],
    suggested: 'Only the messages'
  }
  const question = (): OrchestratorState['questions'][number] =>
    byId(orchestrators.get('p').questions, 'q1', 'question')

  afterEach(() => {
    vi.useRealTimers()
  })

  it("makes only the builder's task wait, and carries on once the author answers in its chat", async () => {
    await goal()
    work.questionAsked('session-elsewhere', { ...asked, id: 'q0' })
    work.questionAsked('builder', asked)
    expect(task().status).toBe('needs-you')
    expect(orchestrators.get('p').questions.map(({ id }) => id)).toEqual(['q1'])
    work.questionAnswered('q1', 'Messages and tool calls')
    expect(question().answer).toMatchObject({ text: 'Messages and tool calls', by: 'author' })
    expect(task().status).toBe('running')
    work.questionAnswered('q1', 'Only the messages')
    expect(question().answer?.text).toBe('Messages and tool calls')
  })

  it("sends the answer from the question's card to the builder", async () => {
    await goal()
    work.questionAsked('builder', asked)
    await work.answerQuestion('p', 'q1', 'Only the messages')
    expect(question().answer).toMatchObject({ text: 'Only the messages', by: 'author' })
    expect(answerQuestion).toHaveBeenCalledWith(
      'builder',
      'q1',
      'Only the messages',
      t('quickReplies.restoredAnswer', { question: asked.text, answer: 'Only the messages' })
    )
    await expect(work.answerQuestion('p', 'q1', 'Again')).rejects.toThrow(
      t('errors.orchestrator.alreadyAnswered')
    )
  })

  it('records the answer to a task put aside without prompting its builder', async () => {
    await goal()
    work.questionAsked('builder', asked)
    await work.putAside('p', task().id)
    await work.answerQuestion('p', 'q1', 'Only the messages')
    expect(question().answer).toMatchObject({ text: 'Only the messages', by: 'author' })
    expect(answerQuestion).not.toHaveBeenCalled()
    expect(task().status).toBe('put-aside')
  })

  it('takes the suggestion once the set time runs out, and says so on the task', async () => {
    await goal()
    vi.useFakeTimers({
      now: new Date(2026, 10, 16, 10, 0),
      toFake: ['Date', 'setTimeout', 'clearTimeout']
    })
    work.questionAsked('builder', asked)
    await vi.advanceTimersByTimeAsync(4 * 60 * 60_000 - 60_000)
    expect(question().answer).toBeNull()
    await vi.advanceTimersByTimeAsync(60_000)
    expect(question().answer).toMatchObject({ text: 'Only the messages', by: 'timeout' })
    expect(answerQuestion).toHaveBeenCalledWith(
      'builder',
      'q1',
      'Only the messages',
      t('orchestrator.agent.question.decided', {
        question: asked.text,
        answer: 'Only the messages'
      })
    )
    expect(notice).toHaveBeenCalledWith('builder', expect.stringContaining('Only the messages'))
    expect(orchestrators.get('p').log.at(-1)).toMatchObject({
      type: 'question-answered',
      by: 'timeout'
    })
  })

  it('stops the clock over quiet hours and decides only after the set time awake', async () => {
    await goal()
    vi.useFakeTimers({
      now: new Date(2026, 10, 16, 20, 0),
      toFake: ['Date', 'setTimeout', 'clearTimeout']
    })
    work.questionAsked('builder', { ...asked, options: [], suggested: null })
    await vi.advanceTimersByTimeAsync(11 * 60 * 60_000)
    expect(question().answer).toBeNull()
    await vi.advanceTimersByTimeAsync(3 * 60 * 60_000)
    expect(question().answer).toMatchObject({
      text: t('orchestrator.question.ownChoice'),
      by: 'timeout'
    })
    const told = t('orchestrator.agent.question.ownChoice', { question: asked.text })
    expect(answerQuestion).toHaveBeenCalledWith('builder', 'q1', told, told)
  })

  it('decides each due question once while the answer to another is still on its way', async () => {
    await goal('First')
    await goal('Second')
    vi.useFakeTimers({
      now: new Date(2026, 10, 16, 10, 0),
      toFake: ['Date', 'setTimeout', 'clearTimeout']
    })
    let delivered = (): void => {}
    answerQuestion.mockImplementationOnce(
      () => new Promise((resolve) => (delivered = () => resolve({})))
    )
    work.questionAsked('builder', asked)
    work.questionAsked('builder-2', { ...asked, id: 'q2' })
    await vi.advanceTimersByTimeAsync(4 * 60 * 60_000)
    await work.changeSettings('p', { tasksAtOnce: 3 })
    await vi.advanceTimersByTimeAsync(0)
    delivered()
    await vi.advanceTimersByTimeAsync(0)
    expect(orchestrators.get('p').questions.map(({ answer }) => answer?.by)).toEqual([
      'timeout',
      'timeout'
    ])
    expect(answerQuestion).toHaveBeenCalledTimes(2)
  })

  it('leaves the choice to the agent when it recommended none of its options', async () => {
    await goal()
    vi.useFakeTimers({
      now: new Date(2026, 10, 16, 10, 0),
      toFake: ['Date', 'setTimeout', 'clearTimeout']
    })
    work.questionAsked('builder', { ...asked, suggested: null })
    await vi.advanceTimersByTimeAsync(4 * 60 * 60_000)
    expect(question().answer?.text).toBe(t('orchestrator.question.ownChoice'))
    const told = t('orchestrator.agent.question.ownChoice', { question: asked.text })
    expect(answerQuestion).toHaveBeenCalledWith('builder', 'q1', told, told)
  })

  it('decides at once when a shorter time set later has already run out', async () => {
    await goal()
    vi.useFakeTimers({
      now: new Date(2026, 10, 16, 10, 0),
      toFake: ['Date', 'setTimeout', 'clearTimeout']
    })
    work.questionAsked('builder', asked)
    vi.setSystemTime(new Date(2026, 10, 16, 11, 30))
    await work.changeSettings('p', { decideQuestionsAfterMinutes: 60 })
    await vi.advanceTimersByTimeAsync(0)
    expect(question().answer?.by).toBe('timeout')
  })

  it('makes a task whose builder is held by a limit wait until it continues, never stuck', async () => {
    await goal()
    const until = '2026-11-16T14:00:00.000Z'
    builder().pausedUntil = until
    await work.onTurnEnd(turn({ stopReason: 'end_turn', error: 'You have hit your limit' }))
    expect(task()).toMatchObject({ status: 'waits-until', waitsUntil: until })
    builder().pausedUntil = '2026-11-16T14:15:00.000Z'
    await work.checkSources(['p'])
    expect(task().waitsUntil).toBe('2026-11-16T14:15:00.000Z')
    builder().pausedUntil = null
    work.turnStarted('builder')
    expect(task()).toMatchObject({ status: 'running', waitsUntil: null })
  })
})
