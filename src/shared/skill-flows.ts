import type { AppState, SessionSkillFlow, Settings, SkillFlow } from './types'

export function newSessionFlowId(
  settings: Pick<Settings, 'newSessionSkillFlowId'>,
  chosen: string | null | undefined
): string | null {
  return chosen === undefined ? settings.newSessionSkillFlowId : chosen
}

export function copySkillFlow(
  flows: SkillFlow[],
  id: string | null | undefined
): SessionSkillFlow | undefined {
  const flow = flows.find((entry) => entry.id === id)
  return flow && { name: flow.name, skills: [...flow.skills] }
}

export function clearFlowDefault(state: AppState, id: string): void {
  if (state.settings.newSessionSkillFlowId === id) state.settings.newSessionSkillFlowId = null
}
