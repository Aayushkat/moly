import { expect, it } from 'vitest'
import { reviewerGaps } from '../../src/renderer/src/reviewer-skills'
import type { SkillVisibilityScopes } from '../../src/shared/skill-visibility'
import type { SkillFlow } from '../../src/shared/types'
import { startState } from '../fixtures/start-accounts'
import { target } from '../fixtures/skills'

const state = startState()
const space = state.spaces[0]
const skills: SkillVisibilityScopes = {
  scopes: [
    {
      scope: { kind: 'base' },
      label: '',
      targets: [target('c', 'claude', '/skills', { review: 'current' })]
    }
  ],
  packs: [],
  plugins: [],
  setPlugins: {}
}
const input = {
  skills,
  flows: [
    { id: 'plan', name: 'Plan', skills: ['review', 'plan'], kind: 'plan' },
    { id: 'task', name: 'Task', skills: ['review', 'task'], kind: 'code' },
    { id: 'unused', name: 'Unused', skills: ['unused'], kind: 'code' }
  ] satisfies SkillFlow[],
  checks: { planChecks: 'Plan', taskChecks: 'Task' },
  agent: 'codex' as const,
  space,
  projectId: 'p'
}
it('combines selected check skills once and excludes unused flows', () => {
  expect(reviewerGaps(input)).toEqual(['review', 'plan', 'task'])
  expect(reviewerGaps({ ...input, agent: 'claude' })).toEqual(['plan', 'task'])
})
it('reads a check only from a preset of its kind', () => {
  expect(reviewerGaps({ ...input, checks: { planChecks: 'Task', taskChecks: 'Plan' } })).toEqual([])
  expect(reviewerGaps({ ...input, checks: { planChecks: 'Plan', taskChecks: 'Plan' } })).toEqual([
    'review',
    'plan'
  ])
})
it('does not warn when checks are disabled', () => {
  expect(reviewerGaps({ ...input, checks: { planChecks: null, taskChecks: null } })).toEqual([])
})
it('uses the project and space visibility rather than another space or base config', () => {
  expect(
    reviewerGaps({ ...input, agent: 'claude', space: { ...space, configMode: 'own' } })
  ).toEqual(['review', 'plan', 'task'])
  const projectSkills = {
    ...skills,
    scopes: [
      {
        scope: { kind: 'project' as const, projectId: 'p' },
        label: '',
        targets: [target('x', 'codex', '/skills', { review: 'current' })]
      }
    ]
  }
  expect(reviewerGaps({ ...input, skills: projectSkills })).toEqual(['plan', 'task'])
  expect(reviewerGaps({ ...input, skills: projectSkills, projectId: 'other' })).toEqual([
    'review',
    'plan',
    'task'
  ])
})
