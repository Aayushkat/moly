import { describe, expect, it } from 'vitest'
import {
  addLevel,
  borderBounds,
  CODEX_RUN,
  defaultWhoBuilds,
  levelFor,
  levelRanges,
  moveBorder,
  OPUS_RUN,
  removeLevel,
  runLabel,
  runWithFreeAccount,
  SONNET_RUN,
  sizeOf,
  validLevels,
  type Level,
  type Run,
  type WhoBuilds
} from '../../src/shared/orchestrator/builders'
import type { AgentKind } from '../../src/shared/types'

const only =
  (...agents: AgentKind[]) =>
  (agent: AgentKind): boolean =>
    agents.includes(agent)

const { levels: DEFAULT_LEVELS } = defaultWhoBuilds([])
const GROK: Run = { agent: 'grok', model: null, effort: null }
const upTos = (levels: Level[]): number[] => levels.map(({ upTo }) => upTo)

describe('who builds a task', () => {
  it('follows 1–4 Codex, 5–6 Sonnet, 7–10 Opus with Opus planning by default', () => {
    const runs = Array.from({ length: 10 }, (_, i) => runLabel(levelFor(i + 1, DEFAULT_LEVELS)))
    expect(runs).toEqual([
      'Codex',
      'Codex',
      'Codex',
      'Codex',
      'Sonnet',
      'Sonnet',
      'Opus',
      'Opus',
      'Opus',
      'Opus'
    ])
    expect(defaultWhoBuilds(['claude', 'codex']).planner).toEqual(OPUS_RUN)
  })

  it('starts every level and the planner on the only agent of a space', () => {
    expect(defaultWhoBuilds(['codex'])).toEqual({
      levels: [{ ...CODEX_RUN, upTo: 10 }],
      planner: CODEX_RUN
    })
    expect(defaultWhoBuilds(['claude'])).toEqual({
      levels: [
        { ...SONNET_RUN, upTo: 6 },
        { ...OPUS_RUN, upTo: 10 }
      ],
      planner: OPUS_RUN
    })
  })

  it('lists the range each level builds', () => {
    expect(levelRanges(DEFAULT_LEVELS).map(({ from, to }) => [from, to])).toEqual([
      [1, 4],
      [5, 6],
      [7, 10]
    ])
  })

  it('accepts only 1 to 5 levels that cover 1 to 10 without gaps or empty ranges', () => {
    const level = (upTo: number): Level => ({ ...CODEX_RUN, upTo })
    expect(validLevels(DEFAULT_LEVELS)).toBe(true)
    expect(validLevels([level(10)])).toBe(true)
    expect(validLevels([])).toBe(false)
    expect(validLevels([level(4), level(9)])).toBe(false)
    expect(validLevels([level(4), level(4), level(10)])).toBe(false)
    expect(validLevels([level(0), level(10)])).toBe(false)
    expect(validLevels([level(4.5), level(10)])).toBe(false)
    expect(validLevels([1, 2, 3, 4, 5, 10].map(level))).toBe(false)
  })

  it('names a size for every complexity', () => {
    expect([1, 3, 4, 6, 7, 10].map(sizeOf)).toEqual([
      'small',
      'small',
      'medium',
      'medium',
      'large',
      'large'
    ])
  })

  it('names a run by its model, or by its agent when it keeps the agent’s own, with its effort', () => {
    expect([CODEX_RUN, SONNET_RUN, GROK].map((run) => runLabel(run))).toEqual([
      'Codex',
      'Sonnet',
      'Grok'
    ])
    expect(runLabel({ agent: 'codex', model: 'gpt-5.5', effort: 'high' })).toBe('gpt-5.5 · high')
  })
})

describe('moving a border', () => {
  it('moves a border without emptying a level or leaving a gap', () => {
    expect(upTos(moveBorder(DEFAULT_LEVELS, 0, 5))).toEqual([5, 6, 10])
    expect(upTos(moveBorder(DEFAULT_LEVELS, 0, 6))).toEqual([5, 6, 10])
    expect(upTos(moveBorder(DEFAULT_LEVELS, 0, 0))).toEqual([1, 6, 10])
    expect(upTos(moveBorder(DEFAULT_LEVELS, 1, 10))).toEqual([4, 9, 10])
    expect(moveBorder(DEFAULT_LEVELS, 2, 8)).toEqual(DEFAULT_LEVELS)
    expect([0, 1].map((index) => borderBounds(DEFAULT_LEVELS, index))).toEqual([
      { min: 1, max: 5 },
      { min: 5, max: 9 }
    ])
  })
})

describe('the run that builds when its agent has no free account', () => {
  const rule = (planner: Run, levels: Level[] = DEFAULT_LEVELS): WhoBuilds => ({ levels, planner })
  const task = (builder: Run, complexity = 5): { builder: Run; complexity: number } => ({
    builder,
    complexity
  })
  const THREE_LEVELS: Level[] = [
    { ...CODEX_RUN, upTo: 3 },
    { ...SONNET_RUN, upTo: 7 },
    { ...OPUS_RUN, upTo: 10 }
  ]

  it.each([
    [
      'its own run while its agent has a free account',
      CODEX_RUN,
      OPUS_RUN,
      ['codex', 'claude'],
      CODEX_RUN
    ],
    ['the planner’s run before any stronger level', CODEX_RUN, GROK, ['claude', 'grok'], GROK],
    ['the planner’s run when its agent is free', CODEX_RUN, OPUS_RUN, ['claude'], OPUS_RUN],
    [
      'the nearest stronger level when the planner’s agent has none',
      CODEX_RUN,
      GROK,
      ['claude'],
      SONNET_RUN
    ],
    ['the nearest weaker level when no stronger one is free', OPUS_RUN, GROK, ['codex'], CODEX_RUN],
    [
      'the stronger level when the planner shares the task’s agent',
      CODEX_RUN,
      CODEX_RUN,
      ['claude'],
      SONNET_RUN
    ],
    ['no other agent, so it waits on its own run', SONNET_RUN, OPUS_RUN, [], SONNET_RUN]
  ] as const)('%s', (_name, builder, planner, free, expected) => {
    expect(runWithFreeAccount(task(builder), rule(planner), only(...free))).toEqual(expected)
  })

  it('looks above the task’s complexity when its run is no longer a level', () => {
    expect(runWithFreeAccount(task(GROK, 8), rule(GROK, THREE_LEVELS), only('claude'))).toEqual(
      OPUS_RUN
    )
    expect(runWithFreeAccount(task(GROK, 2), rule(GROK, THREE_LEVELS), only('claude'))).toEqual(
      SONNET_RUN
    )
  })
})

describe('adding and removing levels', () => {
  const three = defaultWhoBuilds(['codex', 'claude']).levels

  it('splits the widest range and keeps 1 to 10 covered up to five levels', () => {
    let levels = three
    while (levels.length < 5) {
      levels = addLevel(levels)
      expect(validLevels(levels)).toBe(true)
    }
    expect(levels.map(({ upTo }) => upTo)).toEqual([2, 4, 6, 8, 10])
    expect(addLevel(levels)).toEqual(levels)
  })

  it('gives a removed range to the level above, or to the one below when it was the last', () => {
    expect(removeLevel(three, 1).map(({ upTo }) => upTo)).toEqual([4, 10])
    expect(removeLevel(three, 2).map(({ upTo }) => upTo)).toEqual([4, 10])
    expect(removeLevel(three, 2)[1].agent).toBe('claude')
  })

  it('keeps the only level', () => {
    const one = removeLevel(removeLevel(three, 0), 0)
    expect(removeLevel(one, 0)).toEqual(one)
    expect(validLevels(one)).toBe(true)
  })
})
