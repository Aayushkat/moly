import { describe, expect, it } from 'vitest'
import { newPresetName, presetPlaces } from '../../src/renderer/src/review-presets'
import type { SkillFlow } from '../../src/shared/types'

const code: SkillFlow = { id: 'c', name: 'Build flow', skills: ['alpha'], kind: 'code' }
const plan: SkillFlow = { id: 'p', name: 'Plan read', skills: ['beta'], kind: 'plan' }
const projects = [
  { id: 'moly', name: 'molylab' },
  { id: 'notes', name: 'notes-app' }
]
const checks = (
  planChecks: string | null,
  taskChecks: string | null
): { settings: { planChecks: string | null; taskChecks: string | null } } => ({
  settings: { planChecks, taskChecks }
})

describe('presetPlaces', () => {
  it('names new sessions and every orchestrator check that runs the preset', () => {
    const orchestrators = {
      moly: checks('Plan read', 'Build flow'),
      notes: checks(null, 'Build flow')
    }
    expect(presetPlaces(code, { newSessionSkillFlowId: 'c' }, orchestrators, projects)).toEqual([
      'New sessions',
      'molylab orchestrator ②',
      'notes-app orchestrator ②'
    ])
    expect(presetPlaces(plan, { newSessionSkillFlowId: 'c' }, orchestrators, projects)).toEqual([
      'molylab orchestrator ①'
    ])
  })

  it('leaves out a read-only board, which deleting the preset does not change', () => {
    const orchestrators = { moly: { ...checks(null, 'Build flow'), readOnly: true as const } }
    expect(presetPlaces(code, { newSessionSkillFlowId: null }, orchestrators, projects)).toEqual([])
  })

  it('leaves out a slot that names the preset but takes the other kind', () => {
    const orchestrators = { moly: checks('Build flow', 'Plan read') }
    const settings = { newSessionSkillFlowId: 'p' }
    expect(presetPlaces(code, settings, orchestrators, projects)).toEqual([])
    expect(presetPlaces(plan, settings, orchestrators, projects)).toEqual([])
  })
})

describe('newPresetName', () => {
  it('names a new preset by its kind and numbers it past names taken in either kind', () => {
    expect(newPresetName([], 'code')).toBe('New code review preset')
    expect(newPresetName([{ name: 'new plan review preset' }], 'plan')).toBe(
      'New plan review preset 2'
    )
    expect(
      newPresetName(
        [{ name: 'New code review preset' }, { name: 'New code review preset 2' }],
        'code'
      )
    ).toBe('New code review preset 3')
  })
})
