// @vitest-environment jsdom
import { act, createElement } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { AutopilotAndChecks } from '../../src/renderer/src/components/OrchestratorSettings'
import {
  newOrchestrator,
  type OrchestratorState,
  type OrchestratorSettingsChange
} from '../../src/shared/orchestrator/state'
import { useMoly } from '../../src/renderer/src/store'
import type { AppState, LimitSnapshot } from '../../src/shared/types'
import { button, click, flush, mockMoly, render, stubResizeObserver } from '../fixtures/dom'
import { startState } from '../fixtures/start-accounts'

type Saved = OrchestratorSettingsChange
const changeSettings = vi.fn<(projectId: string, change: Saved) => Promise<void>>(async () => {})

beforeEach(() => {
  stubResizeObserver()
  changeSettings.mockClear()
  mockMoly({ changeOrchestratorSettings: changeSettings })
  useMoly.setState({ ...useMoly.getInitialState() }, true)
})
afterEach(() => act(() => useMoly.setState(useMoly.getInitialState(), true)))

async function settingsOf(
  orchestrator: OrchestratorState,
  state: AppState = startState()
): Promise<HTMLElement> {
  const { container } = render(createElement(AutopilotAndChecks, { orchestrator, state }))
  await flush()
  return container
}

async function settings(state?: AppState): Promise<HTMLElement> {
  return settingsOf(newOrchestrator('p', []), state)
}

function saved(): { upTo: number }[] {
  const call = changeSettings.mock.calls.at(-1)
  if (!call) throw new Error('Nothing saved')
  if (!call[1].whoBuilds) throw new Error('No builder change saved')
  return call[1].whoBuilds.levels
}

function usedUp(accountId: string): LimitSnapshot {
  return {
    accountId,
    fiveHour: null,
    weekly: { usedPct: 100, resetsAt: '2999-01-01T00:00:00Z' },
    fetchedAt: '2026-11-14T00:00:00Z',
    source: 'live-event',
    stale: false
  }
}

it('shows each level with its range and a separate planner row', async () => {
  const screen = await settings()
  const levels = [...screen.querySelectorAll('li[aria-label^="Level"]')]
  expect(levels.map((level) => level.getAttribute('aria-label'))).toEqual([
    'Level 1',
    'Level 2',
    'Level 3'
  ])
  expect(levels[2].textContent).toContain('7–10')
  expect(screen.querySelector('[aria-label="Planner"]')).not.toBeNull()
})

it('adds a level and removes one, handing the last level its range back', async () => {
  const screen = await settings()
  await click(button(screen, '+ Add level'))
  expect(saved()).toHaveLength(4)
  await click(button(screen, 'Remove Level 3'))
  expect(saved().map(({ upTo }) => upTo)).toEqual([4, 10])
})

it('cannot add a sixth level or remove the only one', async () => {
  const five = { ...newOrchestrator('p', []) }
  five.settings.whoBuilds.levels = [2, 4, 6, 8, 10].map((upTo) => ({
    agent: 'claude',
    model: null,
    effort: null,
    upTo
  }))
  expect(button(await settingsOf(five), '+ Add level').disabled).toBe(true)
  const one = newOrchestrator('p', [])
  one.settings.whoBuilds.levels = [{ agent: 'claude', model: null, effort: null, upTo: 10 }]
  expect(button(await settingsOf(one), 'Remove Level 1').disabled).toBe(true)
})

it('moves a border by one and stops one short of the next level', async () => {
  const screen = await settings()
  await click(button(screen, 'Higher: Level 1'))
  expect(saved().map(({ upTo }) => upTo)).toEqual([5, 6, 10])
  const edge = newOrchestrator('p', [])
  edge.settings.whoBuilds.levels[0].upTo = 5
  expect(button(await settingsOf(edge), 'Higher: Level 1').disabled).toBe(true)
  expect(button(await settingsOf(edge), 'Lower: Level 1').disabled).toBe(false)
})

it('greys an agent the space has no account of', async () => {
  const screen = await settings()
  await click(button(screen, 'Agent for Level 1'))
  const codex = button(screen, 'Codex')
  expect(codex.getAttribute('aria-disabled')).toBe('true')
  expect(codex.textContent).toContain('no account in this space')
  expect(button(screen, 'Claude').getAttribute('aria-disabled')).not.toBe('true')
})

it('says which agent has no free account', async () => {
  const state = startState()
  useMoly.setState({ limits: [usedUp('a'), usedUp('b')] })
  const rows = [...(await settings(state)).querySelectorAll('li[aria-label^="Level"]')]
  expect(rows[1].textContent).toContain('No free Claude account')
  expect(rows[0].textContent).toContain('No free Codex account')
})

it('says nothing while the agent has a free account', async () => {
  useMoly.setState({ limits: [usedUp('a')] })
  const rows = [...(await settings()).querySelectorAll('li[aria-label^="Level"]')]
  expect(rows[1].textContent).not.toContain('No free')
})

it('saves a picked model and keeps the effort', async () => {
  const state = startState()
  state.agentOffers = { claude: { models: [{ value: 'haiku', name: 'Haiku' }], efforts: [] } }
  const orchestrator = newOrchestrator('p', [])
  orchestrator.settings.whoBuilds.levels[1] = {
    agent: 'claude',
    model: 'sonnet',
    effort: 'high',
    upTo: 6
  }
  const screen = await settingsOf(orchestrator, state)
  await click(button(screen, 'Model for Level 2'))
  await click(button(screen, 'Haiku'))
  expect(changeSettings.mock.calls.at(-1)?.[1].whoBuilds?.levels[1]).toMatchObject({
    model: 'haiku',
    effort: 'high'
  })
})

it('does not warn about the planner having no free account', async () => {
  useMoly.setState({ limits: [usedUp('a'), usedUp('b')] })
  const planner = (await settings()).querySelector('[aria-label="Planner"]')
  expect(planner?.textContent).not.toContain('No free')
})

it('shows Claude with its defaults as the reviewer next to the builder settings', async () => {
  const state = startState()
  state.agentOffers = { claude: { models: [], efforts: [{ value: 'high', name: 'High' }] } }
  const screen = await settings(state)
  await act(async () => {})
  const row = screen.querySelector('[aria-label="Who reviews"]')
  expect(row?.textContent).toContain('Claude')
  expect(row?.textContent).toContain('Default model')
  expect(row?.textContent).toContain('Default effort')
})

it('saves reviewer model and effort without changing builders', async () => {
  const state = startState()
  state.agentOffers = {
    claude: {
      models: [{ value: 'opus', name: 'Opus' }],
      efforts: [{ value: 'high', name: 'High' }]
    }
  }
  const orchestrator = newOrchestrator('p', [])
  const screen = await settingsOf(orchestrator, state)
  await click(button(screen, 'Model for Who reviews'))
  await click(button(screen, 'Opus'))
  expect(changeSettings).toHaveBeenLastCalledWith('p', {
    whoReviews: { agent: 'claude', model: 'opus', effort: null }
  })
  await click(button(screen, 'Effort for Who reviews'))
  await click(button(screen, 'High'))
  expect(changeSettings).toHaveBeenLastCalledWith('p', {
    whoReviews: { agent: 'claude', model: null, effort: 'high' }
  })
})

it('resets the reviewer model and effort when switching agent', async () => {
  const orchestrator = newOrchestrator('p', [])
  orchestrator.settings.whoReviews = { agent: 'codex', model: 'saved-model', effort: 'high' }
  const screen = await settingsOf(orchestrator)
  await click(button(screen, 'Agent for Who reviews'))
  await click(button(screen, 'Claude'))
  expect(changeSettings).toHaveBeenLastCalledWith('p', {
    whoReviews: { agent: 'claude', model: null, effort: null }
  })
})
