import { withFlowKind } from '../../shared/skill-flows'
import type { SkillFlow, StoredSkillFlow } from '../../shared/types'
import { readLibraryIndex } from './library-index'
import { deleteSkillSet, saveSkillSet } from './presets'

export async function readSkillFlows(library: string): Promise<SkillFlow[]> {
  return ((await readLibraryIndex(library)).skillFlows ?? []).map(withFlowKind)
}

export const saveSkillFlow = (library: string, flow: StoredSkillFlow): Promise<void> =>
  saveSkillSet(
    library,
    'skillFlows',
    flow,
    { invalid: 'skillFlows.invalid', nameExists: 'skillFlows.nameExists' },
    { kind: flow.kind }
  )

export const deleteSkillFlow = (library: string, id: string): Promise<void> =>
  deleteSkillSet(library, 'skillFlows', id)
