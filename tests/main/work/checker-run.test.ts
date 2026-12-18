import { expect, it } from 'vitest'
import { checkerRun } from '../../../src/main/work/checker-run'
import type { Run } from '../../../src/shared/orchestrator/builders'

const codexRun: Run = { agent: 'codex', model: 'gpt-5.5', effort: 'high' }
const plain = (agent: Run['agent']): Run => ({ agent, model: null, effort: null })

it.each([
  [
    'Who reviews when it is startable and sees the skill',
    codexRun,
    ['claude', 'codex'],
    ['codex'],
    codexRun
  ],
  [
    'Claude when Who reviews is not startable',
    codexRun,
    ['claude'],
    ['claude', 'codex'],
    plain('claude')
  ],
  [
    'Claude when Who reviews does not see the skill',
    codexRun,
    ['claude', 'codex'],
    ['claude'],
    plain('claude')
  ],
  [
    'the builder’s agent when Claude is not startable',
    null,
    ['grok', 'codex'],
    null,
    plain('codex')
  ],
  [
    'the builder’s agent when Claude does not see the skill',
    null,
    ['claude', 'codex'],
    ['codex', 'grok'],
    plain('codex')
  ],
  [
    'another startable agent when neither Claude nor the builder’s sees the skill',
    null,
    ['claude', 'codex', 'grok'],
    ['grok'],
    plain('grok')
  ],
  ['Who reviews for a step that needs no skill', codexRun, ['claude', 'codex'], null, codexRun],
  ['nothing when no startable agent sees the skill', codexRun, ['codex'], ['claude'], null],
  [
    'nothing when the builder’s agent cannot start and no other sees the skill',
    null,
    ['claude'],
    ['codex'],
    null
  ]
] as const)('picks %s', (_, whoReviews, startable, seeing, expected) => {
  expect(checkerRun({ whoReviews, builder: 'codex', startable, seeing })).toEqual(expected)
})
