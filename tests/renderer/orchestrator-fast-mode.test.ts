// @vitest-environment jsdom
import type { SessionConfigOption } from '@agentclientprotocol/sdk'
import { createElement } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defaultState } from '../../src/main/store'
import { FastModeChip, FastModeStatus } from '../../src/renderer/src/components/FastMode'
import { OrchestratorTasks } from '../../src/renderer/src/components/OrchestratorTasks'
import { agentSessionIds, fastMark } from '../../src/renderer/src/fast-mode-view'
import { dayClockTime } from '../../src/renderer/src/format'
import { useMoly } from '../../src/renderer/src/store'
import { t } from '../../src/renderer/src/strings/t'
import {
  newOrchestrator,
  type FastMode,
  type OrchestratorState
} from '../../src/shared/orchestrator/state'
import type { AppState, LimitSnapshot } from '../../src/shared/types'
import { button, click, flush, mockMoly, render } from '../fixtures/dom'
import { TASK_PLAN } from '../fixtures/orchestrator'
import { sessionOf, taskOf } from '../fixtures/session'

const NOW = new Date('2026-11-20T09:00:00.000Z')
const RESET = '2026-11-23T10:00:00.000Z'
const WHEN = dayClockTime(RESET)

const fastOption = (value: 'on' | 'off'): SessionConfigOption => ({
  type: 'select',
  id: 'fast',
  name: 'Fast mode',
  currentValue: value,
  options: [
    { value: 'off', name: 'Off' },
    { value: 'on', name: 'On' }
  ]
})

const modelOption: SessionConfigOption = {
  type: 'select',
  id: 'model',
  name: 'Model',
  category: 'model',
  currentValue: 'gpt',
  options: [{ value: 'gpt', name: 'GPT' }]
}

const weekly = (accountId: string, resetsAt: string): LimitSnapshot => ({
  accountId,
  fiveHour: null,
  weekly: { usedPct: 20, resetsAt },
  fetchedAt: NOW.toISOString(),
  source: 'oauth-usage',
  stale: false
})

// Two running tasks of the orchestrator: one on Claude, between turns, and one on Codex.
function work(
  fastMode: FastMode | null,
  claudeFast: 'on' | 'off' = fastMode ? 'on' : 'off'
): { state: AppState; orchestrator: OrchestratorState } {
  const state = defaultState()
  state.tasks.push(
    taskOf('claude-task', { projectId: 'p', title: 'Claude task', builderSessionId: 'claude' }),
    taskOf('codex-task', { projectId: 'p', title: 'Codex task', builderSessionId: 'codex' })
  )
  state.sessions.push(
    sessionOf('claude', { taskId: 'claude-task', status: 'idle' }),
    sessionOf('codex', { taskId: 'codex-task', status: 'running', agent: 'codex' })
  )
  const orchestrator = newOrchestrator('p', [])
  orchestrator.settings.fastMode = fastMode
  orchestrator.goals.push({
    id: 'g',
    text: 'Goal',
    source: { kind: 'words' },
    urgent: false,
    addedAt: NOW.toISOString(),
    plan: { state: 'planned' }
  })
  for (const molyTaskId of ['claude-task', 'codex-task'])
    orchestrator.tasks.push({
      id: molyTaskId,
      goalId: 'g',
      title: molyTaskId === 'claude-task' ? 'Claude task' : 'Codex task',
      dependsOn: [],
      molyTaskId,
      step: 'building',
      status: 'running',
      waitsUntil: null,
      ...TASK_PLAN
    })
  useMoly.setState({
    state,
    limits: [weekly('default:claude', RESET), weekly('default:codex', '2026-11-25T10:00:00.000Z')],
    options: { claude: [fastOption(claudeFast)], codex: [modelOption] }
  })
  return { state, orchestrator }
}

const setOrchestratorFastMode = vi.fn(async () => {})

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(NOW)
  setOrchestratorFastMode.mockClear()
  mockMoly({
    readWorkChecks: async () => ({}),
    setOrchestratorFastMode
  })
})

afterEach(() => {
  vi.useRealTimers()
})

function chip(fastMode: FastMode | null): HTMLElement {
  const { container } = render(createElement(FastModeChip, work(fastMode)))
  return container
}

const trigger = (container: HTMLElement): HTMLButtonElement => {
  const found = container.querySelector<HTMLButtonElement>('button[aria-haspopup="menu"]')
  if (!found) throw new Error('Missing the chip')
  return found
}

const boltFill = (element: Element): string | null =>
  element.querySelector('svg')?.getAttribute('fill') ?? null

describe('the fast mode chip', () => {
  it('reads "Fast mode" with an outlined bolt while off', () => {
    const off = trigger(chip(null))
    expect(off.textContent).toBe(t('orchestrator.fastMode.chip'))
    expect(boltFill(off)).toBe('none')
  })

  it('reads until when with a filled bolt while on', () => {
    const until = trigger(chip({ until: RESET }))
    expect(until.textContent).toBe(t('orchestrator.fastMode.chipUntil', { when: WHEN }))
    expect(boltFill(until)).toBe('currentColor')
    expect(trigger(chip({ until: null })).textContent).toBe(t('orchestrator.fastMode.chipOn'))
  })

  it('offers off, on and until the nearest weekly reset of the work, and sends the choice', async () => {
    const container = chip(null)
    await click(trigger(container))

    const menu = container.querySelector('[role="menu"]')
    expect(menu?.getAttribute('aria-label')).toBe(t('orchestrator.fastMode.menu'))
    expect(container.textContent).toContain(t('orchestrator.fastMode.menuLine'))
    expect(container.textContent).toContain(
      t('orchestrator.fastMode.untilResetLine', { when: WHEN })
    )
    expect(button(container, t('orchestrator.fastMode.off')).getAttribute('aria-checked')).toBe(
      'true'
    )

    await click(button(container, t('orchestrator.fastMode.untilReset')))
    expect(setOrchestratorFastMode).toHaveBeenCalledExactlyOnceWith('p', 'until-reset')
  })

  it('turns it on until the author turns it off', async () => {
    const container = chip(null)
    await click(trigger(container))
    expect(container.textContent).toContain(t('orchestrator.fastMode.onLine'))

    await click(button(container, t('orchestrator.fastMode.on')))
    expect(setOrchestratorFastMode).toHaveBeenCalledExactlyOnceWith('p', 'on')
  })

  it('cannot end at a weekly reset when none is known', async () => {
    const container = chip(null)
    useMoly.setState({ limits: [] })
    await flush()
    await click(trigger(container))

    const untilReset = button(container, t('orchestrator.fastMode.untilReset'))
    expect(untilReset.getAttribute('aria-disabled')).toBe('true')
    expect(container.textContent).toContain(t('orchestrator.fastMode.untilResetUnknown'))
    await click(untilReset)
    expect(setOrchestratorFastMode).not.toHaveBeenCalled()
  })
})

describe('the panel status line', () => {
  it('says fast mode is on, until when, with a filled bolt', () => {
    const line = (fastMode: FastMode): Element => {
      const { container } = render(createElement(FastModeStatus, { fastMode }))
      const status = container.querySelector('[role="status"]')
      if (!status) throw new Error('Missing the status line')
      return status
    }
    const until = line({ until: RESET })
    expect(until.textContent).toBe(t('orchestrator.fastMode.statusUntil', { when: WHEN }))
    expect(boltFill(until)).toBe('currentColor')
    expect(line({ until: null }).textContent).toBe(t('orchestrator.fastMode.status'))
  })

  it('is not there while fast mode is off', () => {
    const { container } = render(createElement(FastModeStatus, { fastMode: null }))
    expect(container.textContent).toBe('')
  })
})

describe('the running task marks', () => {
  async function rows(
    fastMode: FastMode | null,
    claudeFast?: 'on' | 'off'
  ): Promise<Record<string, string>> {
    const { container } = render(
      createElement(OrchestratorTasks, {
        ...work(fastMode, claudeFast),
        shown: null,
        openTaskId: null,
        onToggleTask: () => {},
        onTalk: () => {},
        onSettings: () => {}
      })
    )
    await flush()
    return Object.fromEntries(
      [...container.querySelectorAll('li[data-orchestrator-task]')].map((row) => [
        row.getAttribute('aria-label'),
        row.textContent ?? ''
      ])
    )
  }

  it('shows fast on a task in fast mode, between turns too, and no fast mode on one whose agent has none', async () => {
    const shown = await rows({ until: RESET })
    expect(shown['Claude task']).toContain(t('orchestrator.fastMode.taskFast'))
    expect(shown['Codex task']).toContain(t('orchestrator.fastMode.taskNoFast'))
  })

  it('shows no mark while fast mode is off', async () => {
    const shown = await rows(null)
    for (const text of Object.values(shown)) {
      expect(text).not.toContain(t('orchestrator.fastMode.taskNoFast'))
      expect(text).not.toMatch(/\bfast\b/)
    }
  })

  it('shows fast on a session still in fast mode after the setting went off', async () => {
    const shown = await rows(null, 'on')
    expect(shown['Claude task']).toContain(t('orchestrator.fastMode.taskFast'))
    expect(shown['Codex task']).not.toContain(t('orchestrator.fastMode.taskNoFast'))
  })
})

describe('fastMark', () => {
  it('waits until a session whose agent is up has said what it offers', () => {
    expect(fastMark([undefined], true)).toBeNull()
    expect(fastMark([[], undefined], true)).toBeNull()
    expect(fastMark([[fastOption('off')]], true)).toBeNull()
    expect(fastMark([], true)).toBeNull()
  })

  it('is fast once one agent is in fast mode, and no-fast while on when none offers it', () => {
    expect(fastMark([[modelOption], [fastOption('on')]], false)).toBe('fast')
    expect(fastMark([[modelOption], []], true)).toBe('no-fast')
    expect(fastMark([[modelOption]], false)).toBeNull()
  })
})

describe('agentSessionIds', () => {
  it('takes the live sessions of a running task whose agents are up', () => {
    const { state, orchestrator } = work(null)
    state.sessions.push(
      sessionOf('checker', { taskId: 'claude-task', status: 'running' }),
      sessionOf('stopped', { taskId: 'claude-task', status: 'stopped' }),
      sessionOf('archived', {
        taskId: 'claude-task',
        status: 'idle',
        archivedAt: NOW.toISOString()
      })
    )
    const [claudeTask] = orchestrator.tasks

    expect(agentSessionIds(state.sessions, claudeTask)).toEqual(['claude', 'checker'])
    expect(agentSessionIds(state.sessions, { ...claudeTask, status: 'idle' })).toEqual([])
  })
})
