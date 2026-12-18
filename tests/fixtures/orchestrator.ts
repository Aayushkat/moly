import { CODEX_RUN } from '../../src/shared/orchestrator/builders'
import type { OrchestratorTask, TaskPlan } from '../../src/shared/orchestrator/state'

export const TASK_PLAN: TaskPlan = {
  outcome: 'You see it work',
  approach: 'Plainly',
  risks: [],
  complexity: 3,
  builder: CODEX_RUN
}

export const orchestratorTask = (patch: Partial<OrchestratorTask> = {}): OrchestratorTask => ({
  id: 't',
  goalId: 'g',
  title: 'Add hello',
  dependsOn: [],
  molyTaskId: 'm',
  step: 'checking',
  status: 'running',
  waitsUntil: null,
  ...TASK_PLAN,
  ...patch
})
