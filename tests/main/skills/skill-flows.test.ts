import { join } from 'node:path'
import { beforeEach, expect, it } from 'vitest'
import { readLibraryIndex } from '../../../src/main/skills/library-index'
import {
  deleteSkillFlow,
  readSkillFlows,
  saveSkillFlow
} from '../../../src/main/skills/skill-flows'
import { removeLibrarySkills } from '../../../src/main/skills/batch'
import { clearFlowDefault, copySkillFlow, newSessionFlowId } from '../../../src/shared/skill-flows'
import { defaultState } from '../../../src/main/store'
import { seedLibrary, tempRoot } from '../../fixtures/skills'

let library: string
beforeEach(async () => {
  library = join(tempRoot('moly-skill-flows'), 'library')
  await seedLibrary(library, ['alpha', 'beta', 'gamma'], { hash: '', addedAt: '' })
})

it('saves a flow with its steps in order, renames it, reorders and removes steps', async () => {
  await saveSkillFlow(library, { id: 'f', name: ' Build ', skills: ['beta', 'alpha', 'beta'] })
  expect(await readSkillFlows(library)).toEqual([
    { id: 'f', name: 'Build', skills: ['beta', 'alpha'] }
  ])
  await saveSkillFlow(library, { id: 'f', name: 'Ship', skills: ['alpha', 'beta', 'gamma'] })
  await saveSkillFlow(library, { id: 'f', name: 'Ship', skills: ['gamma', 'alpha'] })
  expect(await readSkillFlows(library)).toEqual([
    { id: 'f', name: 'Ship', skills: ['gamma', 'alpha'] }
  ])
})

it('keeps flow names unique ignoring case and rejects invalid names and skills', async () => {
  await saveSkillFlow(library, { id: 'a', name: 'Build', skills: [] })
  await expect(saveSkillFlow(library, { id: 'b', name: ' build ', skills: [] })).rejects.toThrow(
    'A skill flow with this name already exists.'
  )
  await saveSkillFlow(library, { id: 'a', name: 'BUILD', skills: ['alpha'] })
  await expect(saveSkillFlow(library, { id: 'b', name: ' ', skills: [] })).rejects.toThrow(
    'Enter a skill flow name'
  )
  await expect(
    saveSkillFlow(library, { id: 'b', name: 'B', skills: ['../escape'] })
  ).rejects.toThrow()
  expect(await readSkillFlows(library)).toHaveLength(1)
})

it('deletes a flow and prunes removed library skills from flows', async () => {
  await saveSkillFlow(library, { id: 'a', name: 'A', skills: ['alpha', 'beta'] })
  await saveSkillFlow(library, { id: 'b', name: 'B', skills: ['gamma'] })
  await deleteSkillFlow(library, 'b')
  expect((await readLibraryIndex(library)).skillFlows?.map((f) => f.id)).toEqual(['a'])
  await removeLibrarySkills(library, ['alpha'], [], () => [])
  expect((await readSkillFlows(library))[0].skills).toEqual(['beta'])
})

it('deleting a flow clears the choice for new sessions only when it was that flow', () => {
  const state = defaultState()
  state.settings.newSessionSkillFlowId = 'g'
  clearFlowDefault(state, 'f')
  expect(state.settings.newSessionSkillFlowId).toBe('g')
  clearFlowDefault(state, 'g')
  expect(state.settings.newSessionSkillFlowId).toBeNull()
})

it('a new session gets the flow for new sessions unless another choice or none is made', () => {
  const settings = { newSessionSkillFlowId: 'f' }
  expect(newSessionFlowId(settings, undefined)).toBe('f')
  expect(newSessionFlowId(settings, 'g')).toBe('g')
  expect(newSessionFlowId(settings, null)).toBeNull()
  expect(newSessionFlowId({ newSessionSkillFlowId: null }, undefined)).toBeNull()
})

it('a session copy keeps its steps when the flow is edited or deleted later', async () => {
  await saveSkillFlow(library, { id: 'f', name: 'Build', skills: ['alpha', 'beta'] })
  const copy = copySkillFlow(await readSkillFlows(library), 'f')
  await saveSkillFlow(library, { id: 'f', name: 'Renamed', skills: ['gamma'] })
  await deleteSkillFlow(library, 'f')
  expect(copy).toEqual({ name: 'Build', skills: ['alpha', 'beta'] })
  expect(copySkillFlow([], 'f')).toBeUndefined()
  expect(copySkillFlow([{ id: 'f', name: 'x', skills: [] }], null)).toBeUndefined()
})
