import { isAuthorAside } from '../../shared/orchestrator/put-aside'
import { onHoldGoalIds } from '../../shared/orchestrator/hold'
import { mergesOnItsOwn } from '../../shared/orchestrator/merging'
import type { OrchestratorState, OrchestratorTask } from '../../shared/orchestrator/state'
import { plural, t } from './strings/t'

export interface SummaryLine {
  parts: string[]
  needYou: string | null
}

const COUNTED_STEPS = ['planning', 'building', 'checking'] as const

// The line above the orchestrator's composer: autopilot level, tasks per step, what waits for the
// author. Tasks in main or put aside are not at work; a goal being planned counts as
// planning; a stuck task waits for the author's Try once more. A task that waits for the author is
// counted only as such. A held goal counts only as on hold, its tasks and plan nowhere else.
export function summaryLine(state: OrchestratorState): SummaryLine {
  const held = onHoldGoalIds(state)
  const goals = state.goals.filter(({ id }) => !held.has(id))
  const tasks = state.tasks.filter(
    (task) => task.step !== 'merged' && task.status !== 'put-aside' && !held.has(task.goalId)
  )
  const waiting = (task: OrchestratorTask): boolean =>
    task.status === 'needs-you' || task.status === 'stuck'
  const planning = goals.filter(({ plan }) => plan.state === 'planning').length
  const parts = [t(`orchestrator.summary.autopilot.${state.settings.autopilot}`)]
  for (const step of COUNTED_STEPS) {
    const count =
      tasks.filter((task) => task.step === step && !waiting(task)).length +
      (step === 'planning' ? planning : 0)
    if (count > 0) parts.push(t(`orchestrator.summary.${step}`, { count }))
  }
  const checkingPlans = goals.filter(({ plan }) => plan.state === 'checking').length
  if (checkingPlans > 0) parts.push(plural('orchestrator.summary.checkingPlans', checkingPlans))
  const ready = tasks.filter((task) => task.step === 'ready' && !waiting(task)).length
  if (ready > 0)
    parts.push(
      t(
        mergesOnItsOwn(state.settings)
          ? 'orchestrator.summary.ready'
          : 'orchestrator.summary.readyForYou',
        { count: ready }
      )
    )
  if (tasks.length === 0 && planning === 0 && checkingPlans === 0)
    parts.push(t('orchestrator.summary.idle'))
  const putAside = state.tasks.filter(
    (task) => task.step !== 'merged' && isAuthorAside(task) && !held.has(task.goalId)
  ).length
  if (putAside > 0) parts.push(t('orchestrator.summary.putAside', { count: putAside }))
  if (held.size > 0) parts.push(t('orchestrator.summary.onHold', { count: held.size }))
  const needYou =
    tasks.filter(waiting).length + goals.filter(({ plan }) => plan.state === 'proposed').length
  return {
    parts,
    needYou: needYou > 0 ? plural('orchestrator.summary.needYou', needYou) : null
  }
}
