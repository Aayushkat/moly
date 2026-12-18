import { afterEach, describe, expect, it, vi } from 'vitest'
import { t } from '../../../src/renderer/src/strings/t'
import type { LimitSnapshot, Session } from '../../../src/shared/types'
import { sessionOf, taskOf } from '../../fixtures/session'
import {
  newWork,
  notice,
  orchestrators,
  reopenOrchestrators,
  setOfferedOption,
  setWork,
  state,
  withHome,
  withWorkHarness,
  work,
  restart
} from './work-harness'

withWorkHarness()

afterEach(() => {
  vi.useRealTimers()
})

const DAY = 24 * 60 * 60 * 1000
const LAPSED = t('orchestrator.line.fastModeLapsed', { time: '10:00' })

// Every account's weekly limits reset at the one time given.
function weeklyResetAt(at: Date): void {
  setWork(
    newWork({
      limits: {
        snapshot: (accountId) => ({
          accountId,
          fiveHour: null,
          weekly: { usedPct: 10, resetsAt: at.toISOString() },
          fetchedAt: new Date().toISOString(),
          source: 'oauth-usage',
          stale: false
        }),
        exhaustedUntil: () => null
      }
    })
  )
}

function openConversation(): void {
  orchestrators.dispatch('p', {
    type: 'session-opened',
    sessionId: 'orchestrator',
    at: new Date().toISOString()
  })
}

const lapsedLines = (): unknown[][] => notice.mock.calls.filter(([, line]) => line === LAPSED)

const checker = (id: string, taskId: string, by: string, patch: Partial<Session> = {}): Session =>
  sessionOf(id, {
    taskId,
    spawnedBySessionId: by,
    checker: { chain: by, item: 'W1', step: 'review', reminders: 0 },
    ...patch
  })

// A builder with a checker, a planner with a plan checker, the orchestrator's own conversation,
// and a session of a task the orchestrator did not start.
function withWork(): void {
  withHome()
  state.tasks.push(
    taskOf('built', { projectId: 'p', builderSessionId: 'builder' }),
    taskOf('own', { projectId: 'p' })
  )
  state.sessions.push(
    sessionOf('builder', { taskId: 'built' }),
    checker('checker', 'built', 'builder'),
    checker('codex-checker', 'built', 'builder', { agent: 'codex' }),
    sessionOf('planner', { taskId: 'home', planner: true }),
    checker('plan-checker', 'home', 'planner'),
    sessionOf('orchestrator', { taskId: 'home' }),
    sessionOf('own', { taskId: 'own' })
  )
}

describe('fast mode', () => {
  it('reaches the running agent of every work session, not the orchestrator or other work, and nothing is saved', () => {
    withWork()
    const reached = ['builder', 'checker', 'codex-checker', 'planner', 'plan-checker']

    work.setFastMode('p', 'on')

    expect(orchestrators.get('p').settings.fastMode).toEqual({ until: null })
    expect(setOfferedOption.mock.calls).toEqual(reached.map((id) => [id, 'fast', 'on']))

    setOfferedOption.mockClear()
    work.setFastMode('p', 'off')

    expect(orchestrators.get('p').settings.fastMode).toBeNull()
    expect(setOfferedOption.mock.calls).toEqual(reached.map((id) => [id, 'fast', 'off']))
  })

  it('has every work session that starts while it is on ask for it, and none once it is off', () => {
    withWork()
    const asked = (): Record<string, Record<string, string>> =>
      Object.fromEntries(state.sessions.map(({ id }) => [id, work.fastStartOptions(id)]))
    const on = { fast: 'on' }

    work.setFastMode('p', 'on')
    expect(asked()).toEqual({
      builder: on,
      checker: on,
      'codex-checker': on,
      planner: on,
      'plan-checker': on,
      orchestrator: {},
      own: {}
    })

    work.setFastMode('p', 'off')
    expect(Object.values(asked())).toEqual(state.sessions.map(() => ({})))
  })

  it('reaches a running session handed to the orchestrator while it is on', async () => {
    withWork()
    Object.assign(state.sessions.find(({ id }) => id === 'own') ?? {}, { status: 'running' })
    work.setFastMode('p', 'on')
    setOfferedOption.mockClear()

    await work.handOver('own', false)

    expect(setOfferedOption.mock.calls).toEqual([['own', 'fast', 'on']])
  })

  it('ends at the nearest weekly reset ahead among the accounts the work runs on', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-11-20T09:00:00.000Z'))
    withWork()
    Object.assign(state.sessions.find(({ id }) => id === 'checker') ?? {}, { accountId: 'second' })
    const now = Date.now()
    const at = (offset: number): string => new Date(now + offset).toISOString()
    const snapshots: Record<string, Partial<LimitSnapshot>> = {
      'default:claude': {
        fiveHour: { usedPct: 10, resetsAt: at(DAY / 12) },
        weekly: { usedPct: 10, resetsAt: at(3 * DAY) }
      },
      second: { fiveHour: null, weekly: { usedPct: 40, resetsAt: at(DAY) } }
    }
    setWork(
      newWork({
        limits: {
          snapshot: (id) => {
            const known = snapshots[id]
            return known
              ? {
                  accountId: id,
                  fiveHour: null,
                  weekly: null,
                  fetchedAt: at(0),
                  source: 'oauth-usage',
                  stale: false,
                  ...known
                }
              : null
          },
          exhaustedUntil: () => null
        }
      })
    )

    work.setFastMode('p', 'until-reset')

    expect(orchestrators.get('p').settings.fastMode).toEqual({ until: at(DAY) })
  })

  it('refuses to end at a weekly reset when none is known, and stays off', () => {
    withWork()

    expect(() => work.setFastMode('p', 'until-reset')).toThrow(t('orchestrator.fastMode.noReset'))
    expect(orchestrators.get('p').settings.fastMode).toBeNull()
  })

  it('is still on after a restart', async () => {
    work.setFastMode('p', 'on')
    await orchestrators.flush()

    reopenOrchestrators()

    expect(orchestrators.get('p').settings.fastMode).toEqual({ until: null })
  })

  it('turns itself off at the weekly reset, past a wait longer than one timer holds, and says so once', async () => {
    const start = new Date(2026, 10, 20, 9, 0)
    const reset = new Date(2026, 11, 20, 10, 0)
    vi.useFakeTimers({ now: start, toFake: ['Date', 'setTimeout', 'clearTimeout'] })
    withWork()
    openConversation()
    weeklyResetAt(reset)
    work.setFastMode('p', 'until-reset')
    setOfferedOption.mockClear()

    await vi.advanceTimersByTimeAsync(reset.getTime() - start.getTime() - 1)
    expect(orchestrators.get('p').settings.fastMode).toEqual({ until: reset.toISOString() })
    expect(setOfferedOption).not.toHaveBeenCalled()
    expect(lapsedLines()).toEqual([])

    await vi.advanceTimersByTimeAsync(1)
    expect(orchestrators.get('p').settings.fastMode).toBeNull()
    expect(setOfferedOption.mock.calls).toEqual(
      ['builder', 'checker', 'codex-checker', 'planner', 'plan-checker'].map((id) => [
        id,
        'fast',
        'off'
      ])
    )
    expect(lapsedLines()).toEqual([['orchestrator', LAPSED]])

    await vi.advanceTimersByTimeAsync(7 * DAY)
    expect(lapsedLines()).toHaveLength(1)
  })

  it('keeps its line across a restart until a conversation opens, then says it once', async () => {
    const reset = new Date(2026, 10, 23, 10, 0)
    vi.useFakeTimers({
      now: new Date(2026, 10, 20, 9, 0),
      toFake: ['Date', 'setTimeout', 'clearTimeout']
    })
    withWork()
    weeklyResetAt(reset)
    work.setFastMode('p', 'until-reset')

    await vi.advanceTimersByTimeAsync(reset.getTime() - Date.now())
    expect(orchestrators.get('p').settings.fastMode).toBeNull()
    expect(notice).not.toHaveBeenCalled()

    vi.useRealTimers()
    await restart()
    const { sessionId } = await work.openSession('p')
    await work.openSession('p')

    expect(lapsedLines()).toEqual([[sessionId, LAPSED]])
    expect(orchestrators.get('p').fastModeLapsed).toBeUndefined()
  })

  it('drops a line not yet said once the author turns fast mode on again', async () => {
    const reset = new Date(2026, 10, 23, 10, 0)
    vi.useFakeTimers({
      now: new Date(2026, 10, 20, 9, 0),
      toFake: ['Date', 'setTimeout', 'clearTimeout']
    })
    withWork()
    weeklyResetAt(reset)
    work.setFastMode('p', 'until-reset')
    await vi.advanceTimersByTimeAsync(reset.getTime() - Date.now())

    work.setFastMode('p', 'on')
    vi.useRealTimers()
    await work.openSession('p')

    expect(lapsedLines()).toEqual([])
  })

  it('turns off when Moly starts after its reset has passed, and asks no new session for it meanwhile', async () => {
    const reset = new Date(2026, 10, 23, 10, 0)
    vi.useFakeTimers({ now: new Date(2026, 10, 20, 9, 0), toFake: ['Date'] })
    withWork()
    openConversation()
    weeklyResetAt(reset)
    work.setFastMode('p', 'until-reset')
    await work.dispose()
    await orchestrators.flush()

    vi.setSystemTime(new Date(2026, 10, 24, 9, 0))
    reopenOrchestrators()
    setWork(newWork())
    expect(work.fastStartOptions('builder')).toEqual({})
    setOfferedOption.mockClear()
    await work.reconcileAll(['p'])

    await vi.waitFor(() => expect(orchestrators.get('p').settings.fastMode).toBeNull())
    expect(setOfferedOption).toHaveBeenCalledWith('builder', 'fast', 'off')
    expect(lapsedLines()).toEqual([['orchestrator', LAPSED]])
  })
})
