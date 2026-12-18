import { tEnglish } from '../../renderer/src/strings/t'
import { READY_BRANCH } from './landing'
import type { OrchestratorState, OrchestratorTask, TaskMerge } from './state'
import { splitLines } from '../lines'

// How accepted tasks waiting in the ready-to-send branch go to GitHub: a split into pull requests,
// each task whole in one of them, every task with the ready tasks it needs, in the order they go in.

export type ReadyTask = OrchestratorTask & { merge: TaskMerge }

export interface SendGroup {
  title: string
  // In the order their work goes into the pull request.
  tasks: ReadyTask[]
}

// A pull request opened with ready-to-send tasks, as the conversation tells it.
export interface SentPull {
  title: string
  url: string
  taskIds: string[]
}

// For a task, the other ready tasks whose work its branch already holds, as when its builder took
// the ready-to-send branch in after a conflict; it cannot go to GitHub without them.
export type Carries = ReadonlyMap<string, readonly string[]>

const TITLE_MAX = 80

// Accepted into the ready-to-send branch and in no pull request yet, in plan order.
export function readyToSend(state: OrchestratorState): ReadyTask[] {
  const sent = new Set(state.sent.flatMap(({ taskIds }) => taskIds))
  return state.tasks.filter(
    (task): task is ReadyTask =>
      task.step === 'merged' && task.merge?.target === READY_BRANCH && !sent.has(task.id)
  )
}

// Accepted into the ready-to-send branch and not on GitHub's main yet, sent or not, in plan order:
// what the branch holds beyond GitHub's main.
export function onReadyBranch(state: OrchestratorState): ReadyTask[] {
  return state.tasks.filter(
    (task): task is ReadyTask =>
      task.step === 'merged' && task.merge?.target === READY_BRANCH && !task.onGithub
  )
}

// One pull request per goal, joined where a task needs a ready task of another goal.
export function proposeSplit(state: OrchestratorState, carries: Carries): SendGroup[] {
  const ready = readyToSend(state)
  const needs = needsOf(ready, carries)
  const groupOf = new Map(ready.map((task) => [task.id, task.goalId]))
  for (const task of ready)
    for (const need of needs.get(task.id) ?? []) {
      const to = groupOf.get(task.id) ?? task.goalId
      const from = groupOf.get(need) ?? to
      for (const [id, group] of groupOf) if (group === from) groupOf.set(id, to)
    }
  const groups = new Map<string, ReadyTask[]>()
  for (const task of ready) {
    const key = groupOf.get(task.id) ?? task.goalId
    groups.set(key, [...(groups.get(key) ?? []), task])
  }
  return [...groups.values()].map((tasks) => sendGroup(state, tasks, needs))
}

// The author's split as it will be opened, or why it cannot be: every task in it must be ready to
// send, in one pull request only, and together with the ready tasks it needs.
export function checkSplit(
  state: OrchestratorState,
  carries: Carries,
  split: readonly (readonly string[])[]
): { groups: SendGroup[] } | { refusal: string } {
  const ready = readyToSend(state)
  const needs = needsOf(ready, carries)
  const placed = new Map<string, number>()
  for (const [index, ids] of split.entries())
    for (const id of ids) {
      if (!ready.some((task) => task.id === id))
        return { refusal: tEnglish('orchestrator.send.refused.notReady', { id }) }
      if (placed.has(id))
        return {
          refusal: tEnglish('orchestrator.send.refused.twice', { title: titleOf(state, id) })
        }
      placed.set(id, index)
    }
  for (const [id, index] of placed)
    for (const need of needs.get(id) ?? [])
      if (placed.get(need) !== index)
        return {
          refusal: tEnglish('orchestrator.send.refused.together', {
            title: titleOf(state, id),
            needs: titleOf(state, need)
          })
        }
  return {
    groups: split.map((ids) =>
      sendGroup(
        state,
        ready.filter((task) => ids.includes(task.id)),
        needs
      )
    )
  }
}

// The ready tasks each ready task needs: those it depends on and those whose work it holds.
function needsOf(ready: ReadyTask[], carries: Carries): Map<string, string[]> {
  const ids = new Set(ready.map(({ id }) => id))
  return new Map(
    ready.map((task) => [
      task.id,
      [...new Set([...task.dependsOn, ...(carries.get(task.id) ?? [])])].filter(
        (id) => id !== task.id && ids.has(id)
      )
    ])
  )
}

// Every task after the tasks it needs, otherwise in plan order.
function sendGroup(
  state: OrchestratorState,
  tasks: ReadyTask[],
  needs: Map<string, string[]>
): SendGroup {
  const ordered: ReadyTask[] = []
  const visit = (task: ReadyTask, path: Set<string>): void => {
    if (ordered.includes(task) || path.has(task.id)) return
    path.add(task.id)
    for (const need of needs.get(task.id) ?? []) {
      const needed = tasks.find(({ id }) => id === need)
      if (needed) visit(needed, path)
    }
    ordered.push(task)
  }
  for (const task of tasks) visit(task, new Set())
  const goals = [...new Set(tasks.map(({ goalId }) => goalId))]
  const text = goals
    .map((id) => splitLines(state.goals.find((goal) => goal.id === id)?.text ?? id)[0].trim())
    .join('; ')
  return {
    title: text.length > TITLE_MAX ? `${text.slice(0, TITLE_MAX - 1).trimEnd()}…` : text,
    tasks: ordered
  }
}

function titleOf(state: OrchestratorState, id: string): string {
  return state.tasks.find((task) => task.id === id)?.title ?? id
}
