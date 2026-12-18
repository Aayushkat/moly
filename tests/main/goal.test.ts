import { expect, it } from 'vitest'
import { goalPrompt, goalSnapshotOf } from '../../src/main/agents/goal'
import { goalToggle } from '../../src/shared/goal'
import { t } from '../../src/renderer/src/strings/t'

function air(goal: unknown): unknown {
  return { jetbrains: { air: { goal } } }
}

it("reads the fields the row shows from either agent's snapshot", () => {
  expect(
    goalSnapshotOf(
      air({
        objective: 'Ship it',
        status: 'active',
        iterations: 3,
        lastReason: 'Tests still fail',
        createdAt: 1,
        controlMethod: '_session/goal'
      })
    )
  ).toEqual({ objective: 'Ship it', status: 'active', iterations: 3 })
  expect(
    goalSnapshotOf(
      air({
        objective: 'Ship it',
        status: 'limited',
        tokensUsed: 1200,
        timeUsedSeconds: 75,
        tokenBudget: 5000,
        updatedAt: 2
      })
    )
  ).toEqual({ objective: 'Ship it', status: 'limited', tokensUsed: 1200, timeUsedSeconds: 75 })
})

it('null is a cleared goal; anything that is not a goal snapshot is no update', () => {
  expect(goalSnapshotOf(air(null))).toBeNull()
  expect(goalSnapshotOf(undefined)).toBeUndefined()
  expect(goalSnapshotOf({ jetbrains: { air: { loadReplayEnd: true } } })).toBeUndefined()
  for (const goal of [
    'Ship it',
    { objective: 3, status: 'active' },
    { objective: '', status: 'active' },
    { objective: 'Ship it', status: 'sleeping' }
  ]) {
    expect(goalSnapshotOf(air(goal))).toBeUndefined()
  }
})

it('Set sends the trimmed objective as a /goal prompt for both agents', () => {
  for (const agent of ['claude', 'codex'] as const) {
    expect(goalPrompt(agent, { type: 'set', objective: '  Ship it \n' })).toBe('/goal Ship it')
  }
})

it('an empty objective and one that is a /goal subcommand are refused', () => {
  expect(() => goalPrompt('claude', { type: 'set', objective: '  ' })).toThrow(
    t('errors.goalEmpty')
  )
  for (const objective of ['clear', ' Pause ', 'RESUME']) {
    expect(() => goalPrompt('codex', { type: 'set', objective })).toThrow(
      t('errors.goalReserved', { objective: objective.trim() })
    )
  }
})

it("Remove is Claude's /goal clear prompt and Codex's clear RPC", () => {
  expect(goalPrompt('claude', { type: 'clear' })).toBe('/goal clear')
  expect(goalPrompt('codex', { type: 'clear' })).toBeNull()
})

it('Pause and Resume are Codex /goal prompts and refused for Claude', () => {
  expect(goalPrompt('codex', { type: 'pause' })).toBe('/goal pause')
  expect(goalPrompt('codex', { type: 'resume' })).toBe('/goal resume')
  expect(() => goalPrompt('claude', { type: 'pause' })).toThrow(t('errors.goalUnsupported'))
  expect(() => goalPrompt('claude', { type: 'resume' })).toThrow(t('errors.goalUnsupported'))
})

it('the row offers Pause for an active Codex goal, Resume for a paused one, and neither for Claude', () => {
  expect(goalToggle('codex', 'active')).toBe('pause')
  expect(goalToggle('codex', 'paused')).toBe('resume')
  for (const status of ['blocked', 'limited', 'complete'] as const) {
    expect(goalToggle('codex', status)).toBeNull()
  }
  for (const status of ['active', 'paused'] as const) {
    expect(goalToggle('claude', status)).toBeNull()
  }
})
