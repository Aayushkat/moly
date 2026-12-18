import { randomUUID } from 'node:crypto'
import { rm } from 'node:fs/promises'
import { join } from 'node:path'
import { messageOf } from '../../shared/errors'
import {
  hasFrontendWork,
  MAX_TURN_FILES,
  MAX_TURNS_PER_TASK,
  type FrontendTurn
} from '../../shared/frontend-mode'
import type { Task, TurnEnd, WriteOverlap } from '../../shared/types'
import { t, tEnglish } from '../../renderer/src/strings/t'
import { KeyedQueue } from '../keyed-queue'
import type { SessionManager } from '../agents/session-manager'
import { byId } from '../../shared/by-id'
import type { StateStore } from '../store'
import {
  currentStates,
  diffManifests,
  planRevert,
  pruneCheckpoints,
  readManifest,
  restore,
  snapshot,
  type CheckpointStore
} from './checkpoint'
import { splitLines } from '../../shared/lines'

const MAX_REPLY_CHARS = 300

const isOpen = (turn: FrontendTurn): boolean => turn.endedAt === null

export class FrontendTurns {
  private readonly deps: {
    store: StateStore
    sessions: Pick<
      SessionManager,
      'beforeDispatch' | 'beforeTurn' | 'onTurnEnd' | 'onOverlap' | 'isWorking' | 'withTaskWrite'
    >
    checkpointsDir: string
    gitEnv: (projectId: string) => Promise<NodeJS.ProcessEnv>
  }

  private readonly unsubscribe: (() => void)[]
  // Sessions whose before-snapshot is running, mapped to whether their turn ended meanwhile.
  private readonly opening = new Map<string, boolean>()
  private readonly announcedReverts = new Map<string, Set<string>>()
  // Per task: snapshots with the records that reference them, restores and pruning run one at a time.
  private readonly checkpointWork = new KeyedQueue()

  constructor(deps: FrontendTurns['deps']) {
    this.deps = deps
    this.unsubscribe = [
      deps.sessions.beforeDispatch((sessionId) => this.open(sessionId)),
      deps.sessions.beforeTurn((sessionId) => this.revertContext(sessionId)),
      deps.sessions.onTurnEnd((event) => this.close(event)),
      deps.sessions.onOverlap((overlap) => this.addOverlap(overlap))
    ]
  }

  reconcile(sessionIds: ReadonlySet<string>): void {
    for (const id of this.announcedReverts.keys())
      if (!sessionIds.has(id)) this.announcedReverts.delete(id)
  }

  dispose(): void {
    for (const stop of this.unsubscribe.splice(0)) stop()
  }

  // Records a quit left open can never get an after-snapshot.
  closeInterrupted(): void {
    const endedAt = new Date().toISOString()
    this.deps.store.update((draft) => {
      for (const turn of draft.frontendTurns.filter(isOpen)) {
        turn.endedAt = endedAt
        turn.error = t('frontend.interrupted')
      }
    })
  }

  async revert(taskId: string, turnId: string): Promise<void> {
    await this.deps.sessions.withTaskWrite(taskId, async () => {
      const state = this.deps.store.get()
      const turn = state.frontendTurns.find(({ id }) => id === turnId)
      if (turn?.taskId !== taskId) throw new Error(t('frontend.turnGone'))
      if (!turn.after || turn.tooMany !== null || turn.error !== null || turn.revertedAt)
        throw new Error(t('frontend.turnNotRevertable'))
      const task = byId(state.tasks, taskId, 'task')
      const plan = planRevert(turn.files, await currentStates(task.worktreePath, turn.files))
      if ('conflicts' in plan)
        throw new Error(t('frontend.revertConflict', { files: plan.conflicts.join(', ') }))
      const env = await this.deps.gitEnv(task.projectId)
      await this.checkpointWork.run(taskId, () =>
        restore(task.worktreePath, this.checkpoints(taskId), plan.steps, env)
      )
      this.patch(turnId, (draft) => {
        draft.revertedAt = new Date().toISOString()
      })
    })
  }

  async forget(taskId: string): Promise<void> {
    this.deps.store.update((draft) => {
      draft.frontendTurns = draft.frontendTurns.filter((turn) => turn.taskId !== taskId)
    })
    await this.checkpointWork.run(taskId, () =>
      rm(this.checkpoints(taskId).dir, { recursive: true, force: true })
    )
  }

  // Runs once the dropped records are in the file, so a crash cannot leave a record without its data.
  private async prune(taskId: string): Promise<void> {
    await this.checkpointWork.run(taskId, async () => {
      await this.deps.store.flush()
      const keep = new Set(
        this.deps.store
          .get()
          .frontendTurns.filter((turn) => turn.taskId === taskId)
          .flatMap(({ before, after }) => (after ? [before, after] : [before]))
      )
      await pruneCheckpoints(this.checkpoints(taskId), keep)
    })
  }

  private checkpoints(taskId: string): CheckpointStore {
    return { dir: join(this.deps.checkpointsDir, taskId) }
  }

  private revertContext(sessionId: string): string[] {
    const state = this.deps.store.get()
    if (!state.sessions.some(({ id }) => id === sessionId)) return []
    return state.frontendTurns
      .filter(
        (turn) =>
          turn.sessionId === sessionId &&
          turn.revertedAt !== null &&
          !this.announcedReverts.get(sessionId)?.has(turn.id)
      )
      .map((turn) => {
        const announced = this.announcedReverts.get(sessionId) ?? new Set<string>()
        announced.add(turn.id)
        this.announcedReverts.set(sessionId, announced)
        return tEnglish('prompts.frontendReverted', {
          files: turn.files.map(({ path }) => path).join(', ')
        })
      })
  }

  private patch(turnId: string, change: (turn: FrontendTurn) => void): void {
    this.deps.store.update((draft) => {
      const turn = draft.frontendTurns.find(({ id }) => id === turnId)
      if (turn) change(turn)
    })
  }

  private async open(sessionId: string): Promise<void> {
    const state = this.deps.store.get()
    const session = state.sessions.find(({ id }) => id === sessionId)
    if (!session || !hasFrontendWork(state, sessionId)) return
    // A batch sent during the autonomous tail joins the open record: one record spans the session's
    // work until it settles.
    if (state.frontendTurns.some((turn) => turn.sessionId === sessionId && isOpen(turn))) return
    const task = byId(state.tasks, session.taskId, 'task')
    this.opening.set(sessionId, false)
    const orphaned = await this.checkpointWork.run(task.id, () => this.record(task, sessionId))
    if (orphaned)
      this.prune(task.id).catch((error: unknown) => {
        console.error("Pruning a task's checkpoints failed", error)
      })
  }

  // Saves the before-snapshot and its record; resolves to whether a manifest lost its record: the
  // cancelled batch's snapshot or the turns dropped past the cap.
  private async record(task: Task, sessionId: string): Promise<boolean> {
    const checkpoints = this.checkpoints(task.id)
    let before: string
    let cancelled: boolean
    try {
      const last = this.deps.store.get().frontendTurns.findLast((turn) => turn.taskId === task.id)
      const previous = last && (await readManifest(checkpoints, last.after ?? last.before))
      before = (
        await snapshot(
          task.worktreePath,
          checkpoints,
          previous ?? null,
          await this.deps.gitEnv(task.projectId)
        )
      ).id
    } catch (error) {
      throw new Error(t('frontend.checkpointFailed', { message: messageOf(error) }), {
        cause: error
      })
    } finally {
      cancelled = this.opening.get(sessionId) === true
      this.opening.delete(sessionId)
    }
    if (cancelled) return true
    let dropped = false
    this.deps.store.update((draft) => {
      draft.frontendTurns.push({
        id: randomUUID(),
        taskId: task.id,
        sessionId,
        startedAt: new Date().toISOString(),
        endedAt: null,
        before,
        after: null,
        files: [],
        tooMany: null,
        notCovered: [],
        overlap: [],
        reply: '',
        stopReason: null,
        error: null,
        revertedAt: null
      })
      const own = draft.frontendTurns.filter((turn) => turn.taskId === task.id)
      const old = new Set(own.slice(0, Math.max(0, own.length - MAX_TURNS_PER_TASK)))
      draft.frontendTurns = draft.frontendTurns.filter((turn) => !old.has(turn))
      dropped = old.size > 0
    })
    return dropped
  }

  private async close(event: TurnEnd): Promise<void> {
    if (this.deps.sessions.isWorking(event.sessionId)) return
    const state = this.deps.store.get()
    const turn = state.frontendTurns.find(
      (candidate) => candidate.sessionId === event.sessionId && isOpen(candidate)
    )
    const task = state.tasks.find(({ id }) => id === turn?.taskId)
    if (!turn || !task) {
      if (this.opening.has(event.sessionId)) this.opening.set(event.sessionId, true)
      return
    }
    await this.checkpointWork.run(task.id, () => this.seal(task, turn, event))
  }

  private async seal(task: Task, turn: FrontendTurn, event: TurnEnd): Promise<void> {
    const checkpoints = this.checkpoints(task.id)
    const eventError = event.error ? messageOf(event.error) : null
    let closed: Pick<FrontendTurn, 'after' | 'files' | 'tooMany' | 'notCovered' | 'error'>
    try {
      const before = await readManifest(checkpoints, turn.before)
      if (!before) throw new Error(t('checkpoint.missing'))
      const after = await snapshot(
        task.worktreePath,
        checkpoints,
        before,
        await this.deps.gitEnv(task.projectId)
      )
      const files = diffManifests(before, after)
      const tooMany = files.length > MAX_TURN_FILES
      closed = {
        after: after.id,
        files: tooMany ? [] : files,
        tooMany: tooMany ? files.length : null,
        notCovered: after.notCovered,
        error: eventError
      }
    } catch (error) {
      closed = {
        after: null,
        files: [],
        tooMany: null,
        notCovered: [],
        error: eventError ?? messageOf(error)
      }
    }
    this.patch(turn.id, (draft) => {
      Object.assign(draft, closed, {
        endedAt: new Date().toISOString(),
        stopReason: event.stopReason,
        reply: splitLines(event.finalMessage.trim())[0].slice(0, MAX_REPLY_CHARS)
      })
    })
  }

  private addOverlap({ holderId, sessionId }: WriteOverlap): void {
    const state = this.deps.store.get()
    const turn = state.frontendTurns.find(
      (candidate) => candidate.sessionId === holderId && isOpen(candidate)
    )
    const other = state.sessions.find(({ id }) => id === sessionId)
    if (!turn || !other) return
    const label = other.name
    if (!turn.overlap.includes(label))
      this.patch(turn.id, (draft) => {
        draft.overlap.push(label)
      })
  }
}
