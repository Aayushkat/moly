import {
  NO_PULL_REQUESTS,
  type PullRequestsView,
  type PullsSnapshot,
  type RepositoryPulls
} from '../../shared/pull-requests'
import type { AppState, Project } from '../../shared/types'

export const FOCUSED_MS = 60_000
export const BACKGROUND_MS = 300_000
// The shortest gap between a read and one asked for by a turn end, so busy agents do not hammer gh.
export const TURN_GAP_MS = 15_000

const OPENS_PULL = /\bgh\s+pr\s+create\b/

export function nextReadDelay(o: {
  open: boolean
  focused: boolean
  wanted: boolean
  sinceRead: number
}): number | null {
  const poll = o.open ? (o.focused ? FOCUSED_MS : BACKGROUND_MS) : Infinity
  const due = Math.min(poll, o.wanted ? TURN_GAP_MS : Infinity)
  return due === Infinity ? null : Math.max(0, due - o.sinceRead)
}

interface Repository {
  readAt: number
  // Whether the last good read had a pull request open for one of the project's worktrees, or one
  // Moly follows.
  open: boolean
  // A turn ended since the last read began, so another read is due.
  wanted: boolean
  reading: boolean
  timer: NodeJS.Timeout | null
}

// Reads a repository's pull requests at start, when a turn in it ends and on focus, then keeps
// polling it only while one of its worktrees has a pull request open.
export class PullRequestWatcher {
  private readonly repositories = new Map<string, Repository>()
  private view = NO_PULL_REQUESTS
  private disposed = false

  constructor(
    private readonly d: {
      state: () => AppState
      read: (project: Project) => Promise<RepositoryPulls | null>
      focused: () => boolean
      // Branches of pull requests Moly follows that no worktree of the project has.
      followed: (projectId: string) => readonly string[]
      emit: (view: PullRequestsView) => void
    }
  ) {}

  start(): void {
    for (const id of this.projectsWithWorktrees()) void this.read(id)
  }

  current(): PullsSnapshot {
    const read = [...this.repositories].filter(([, { readAt }]) => readAt > 0).map(([id]) => id)
    return { view: this.view, read: new Set(read) }
  }

  publish(): void {
    if (!this.disposed) this.d.emit(this.view)
  }

  focusChanged(): void {
    const focused = this.d.focused()
    for (const id of this.projectsWithWorktrees()) {
      const repository = this.repositories.get(id)
      if (focused && (!repository || Date.now() - repository.readAt >= FOCUSED_MS))
        void this.read(id)
      else this.schedule(id)
    }
  }

  turnEnded(sessionId: string): void {
    const projectId = this.taskOf(sessionId)?.projectId
    if (!projectId) return
    const repository = this.repositories.get(projectId)
    if (!repository) {
      void this.read(projectId)
      return
    }
    repository.wanted = true
    this.schedule(projectId)
  }

  // Right after Moly pushed to a pull request or opened one; a read already under way is followed
  // by another once the turn gap passed, as it may have started before the push.
  readNow(projectId: string): void {
    const repository = this.repositories.get(projectId)
    if (!repository?.reading) {
      void this.read(projectId)
      return
    }
    repository.wanted = true
  }

  // A shell tool call carries its command as a string or, from Codex, as argv.
  toolCalled(sessionId: string, rawInput: unknown): void {
    const command =
      typeof rawInput === 'object' && rawInput !== null && 'command' in rawInput
        ? rawInput.command
        : null
    const text = Array.isArray(command) ? command.join(' ') : command
    if (typeof text !== 'string' || !OPENS_PULL.test(text)) return
    const task = this.taskOf(sessionId)
    if (!task || this.view.openers[task.id] === sessionId) return
    this.view = { ...this.view, openers: { ...this.view.openers, [task.id]: sessionId } }
    this.publish()
  }

  dispose(): void {
    this.disposed = true
    for (const repository of this.repositories.values())
      if (repository.timer) clearTimeout(repository.timer)
    this.repositories.clear()
  }

  private taskOf(sessionId: string): { id: string; projectId: string } | undefined {
    const state = this.d.state()
    const session = state.sessions.find(({ id }) => id === sessionId)
    return state.tasks.find(({ id }) => id === session?.taskId)
  }

  private projectsWithWorktrees(): string[] {
    return [...new Set(this.d.state().tasks.map(({ projectId }) => projectId))]
  }

  private async read(projectId: string): Promise<void> {
    if (this.disposed) return
    const repository = this.repositories.get(projectId) ?? {
      readAt: 0,
      open: false,
      wanted: false,
      reading: false,
      timer: null
    }
    this.repositories.set(projectId, repository)
    if (repository.reading) return
    if (repository.timer) clearTimeout(repository.timer)
    repository.timer = null
    const state = this.d.state()
    const project = state.projects.find(({ id }) => id === projectId)
    if (!project) {
      this.forget(projectId)
      return
    }
    repository.reading = true
    repository.wanted = false
    const result = await this.d.read(project)
    repository.reading = false
    if (this.disposed) return
    repository.readAt = Date.now()
    if (result?.kind !== 'failed') {
      const branches = new Set([
        ...this.d
          .state()
          .tasks.filter((task) => task.projectId === projectId)
          .map(({ branch }) => branch),
        ...this.d.followed(projectId)
      ])
      repository.open = result?.pulls.some((pull) => branches.has(pull.branch)) ?? false
    }
    const repositories = { ...this.view.repositories }
    if (result) repositories[projectId] = result
    else delete repositories[projectId]
    this.view = { ...this.view, repositories }
    this.publish()
    this.schedule(projectId)
  }

  private schedule(projectId: string): void {
    const repository = this.repositories.get(projectId)
    if (!repository || repository.reading || this.disposed) return
    if (repository.timer) clearTimeout(repository.timer)
    const delay = nextReadDelay({
      open: repository.open,
      focused: this.d.focused(),
      wanted: repository.wanted,
      sinceRead: Date.now() - repository.readAt
    })
    repository.timer = delay === null ? null : setTimeout(() => void this.read(projectId), delay)
  }

  private forget(projectId: string): void {
    this.repositories.delete(projectId)
    const repositories = { ...this.view.repositories }
    delete repositories[projectId]
    this.view = { ...this.view, repositories }
    this.publish()
  }
}
