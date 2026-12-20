import { mergeable, retestsForMerge } from './merging'
import type { OrchestratorState, OrchestratorTask } from './state'

export const MERGE_BATCH_SIZE = 5

// Ready tasks tested together on a copy of the target, to land on it together.
export interface MergeBatch {
  // The tasks under test now, in the order they land.
  taskIds: string[]
  target: string
  // The target's commit the combined copy was made from.
  base: string
  // After a failed batch: the halves still to test, the next one first. Nothing else merges until
  // they are all through.
  pending: string[][]
}

// The queue's head and up to MERGE_BATCH_SIZE - 1 tasks behind it, in order. A task that merges
// alone goes by itself and ends the batch before it.
export function nextMergeBatch(
  queue: readonly OrchestratorTask[],
  mergesAlone: (task: OrchestratorTask) => boolean
): OrchestratorTask[] {
  const [head, ...behind] = queue
  if (!head) return []
  if (mergesAlone(head)) return [head]
  const alone = behind.findIndex(mergesAlone)
  return [head, ...(alone === -1 ? behind : behind.slice(0, alone))].slice(0, MERGE_BATCH_SIZE)
}

// A failed batch tests its first half, the larger one, and keeps the second for after it landed.
// A batch of one cannot be split: its task is the one that failed.
export function splitMergeBatch(batch: MergeBatch): MergeBatch | null {
  if (batch.taskIds.length < 2) return null
  const middle = Math.ceil(batch.taskIds.length / 2)
  return {
    ...batch,
    taskIds: batch.taskIds.slice(0, middle),
    pending: [batch.taskIds.slice(middle), ...batch.pending]
  }
}

// Still ready and free to merge with the batch: not put aside, held, or asked to be accepted by
// the author, who merges it out of order.
function waits(task: OrchestratorTask | undefined): boolean {
  return task !== undefined && mergeable(task) && task.acceptAskedAt === undefined
}

// Ready, or testing again after taking the target in: what a batch can start with.
export function joinsBatch(task: OrchestratorTask | undefined): boolean {
  if (task === undefined) return false
  const retesting = retestsForMerge(task) && task.status === 'running'
  return waits(task) || (task.acceptAskedAt === undefined && retesting)
}

// A member of the batch under test is one that can still join it, or that the batch itself landed:
// a task the author merged ahead of it moved the target away from what was tested.
function testsInBatch(task: OrchestratorTask | undefined): boolean {
  return joinsBatch(task) || (task?.step === 'merged' && task.merge?.by === 'autopilot')
}

// A member of the batch under test that left ready invalidates it, as what was tested is no longer
// what would merge, and with it the halves that waited for it; one waiting in a half just drops out
// of it. A batch that names a task twice or more than it may hold is no batch.
export function settleMergeBatch(state: OrchestratorState): void {
  const batch = state.mergeBatch
  if (!batch) return
  const tasks = new Map(state.tasks.map((task) => [task.id, task]))
  const named = [...batch.taskIds, ...batch.pending.flat()]
  if (
    batch.taskIds.length > MERGE_BATCH_SIZE ||
    new Set(named).size !== named.length ||
    !batch.taskIds.every((id) => testsInBatch(tasks.get(id)))
  ) {
    delete state.mergeBatch
    return
  }
  batch.pending = batch.pending
    .map((half) => half.filter((id) => waits(tasks.get(id))))
    .filter((half) => half.length > 0)
}

// Where a task stands among those the batch holds back: under test, then each waiting half in order.
export function batchPlace(state: OrchestratorState, taskId: string): number {
  const { mergeBatch } = state
  if (!mergeBatch) return Number.POSITIVE_INFINITY
  const place = [...mergeBatch.taskIds, ...mergeBatch.pending.flat()].indexOf(taskId)
  return place === -1 ? Number.POSITIVE_INFINITY : place
}
