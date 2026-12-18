import { describe, expect, it } from 'vitest'
import {
  addRow,
  draftChanged,
  draftSkills,
  moveRow,
  startDraft,
  toggleRemoved
} from '../../src/renderer/src/skill-flow-draft'

const SKILLS = ['a', 'b', 'c']

describe('the skill flow draft', () => {
  it('keeps a removed skill in view until Apply and drops it from the result', () => {
    const rows = toggleRemoved(startDraft(SKILLS), 1)
    expect(rows.map(({ name }) => name)).toEqual(SKILLS)
    expect(draftSkills(rows)).toEqual(['a', 'c'])
    expect(draftSkills(toggleRemoved(rows, 1))).toEqual(SKILLS)
  })

  it('moves a skill and stays put at the ends', () => {
    const rows = startDraft(SKILLS)
    expect(draftSkills(moveRow(rows, 2, -1))).toEqual(['a', 'c', 'b'])
    expect(moveRow(rows, 0, -1)).toBe(rows)
    expect(moveRow(rows, 2, 1)).toBe(rows)
  })

  it('appends an added skill last', () => {
    expect(draftSkills(addRow(startDraft(SKILLS), 'd'))).toEqual(['a', 'b', 'c', 'd'])
  })

  it('is changed only when the kept skills or their order differ', () => {
    const rows = startDraft(SKILLS)
    expect(draftChanged(rows, SKILLS)).toBe(false)
    expect(draftChanged(toggleRemoved(rows, 0), SKILLS)).toBe(true)
    expect(draftChanged(moveRow(rows, 1, 1), SKILLS)).toBe(true)
    expect(draftChanged(toggleRemoved(toggleRemoved(rows, 0), 0), SKILLS)).toBe(false)
  })
})
