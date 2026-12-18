import type { SkillFlow } from '../../shared/types'
import { readLibraryIndex } from './library-index'
import { deleteSkillSet, saveSkillSet } from './presets'

export async function readSkillFlows(library: string): Promise<SkillFlow[]> {
  return (await readLibraryIndex(library)).skillFlows ?? []
}

export const saveSkillFlow = (library: string, flow: SkillFlow): Promise<void> =>
  saveSkillSet(library, 'skillFlows', flow, {
    invalid: 'skillFlows.invalid',
    nameExists: 'skillFlows.nameExists'
  })

export const deleteSkillFlow = (library: string, id: string): Promise<void> =>
  deleteSkillSet(library, 'skillFlows', id)
