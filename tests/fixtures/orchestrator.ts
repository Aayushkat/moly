import { CODEX_RUN } from '../../src/shared/orchestrator/builders'
import type { TaskPlan } from '../../src/shared/orchestrator/state'

export const TASK_PLAN: TaskPlan = {
  outcome: 'You see it work',
  approach: 'Plainly',
  risks: [],
  complexity: 3,
  builder: CODEX_RUN
}
