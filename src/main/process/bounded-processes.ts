import { messageOf } from '../../shared/errors'
import { cliArgv, type CliCommand } from '../agents/cli-command'
import { spawnProcess, type ChildProcess } from './spawn'
import { stopProcessTree } from './stop-tree'

/** How a bounded run ended. `stopError`: the deadline came and stopping the process failed; it is still held. */
export type BoundedEnd =
  | { kind: 'exit'; code: number }
  | { kind: 'error'; message: string }
  | { kind: 'killed' }
  | { kind: 'deadline'; stopError: string | null }

export interface BoundedRun {
  deadlineMs: number
  env?: NodeJS.ProcessEnv
  onStdout?: (chunk: Buffer) => void
  onStderr?: (chunk: Buffer) => void
}

interface Running {
  child: ChildProcess
  startedAt: number
  closed: Promise<void>
}

/**
 * Child processes with no stdin, so none can wait on a prompt or a password, each stopped with everything it
 * started once its deadline passes. dispose stops every one still running, a run that failed to stop included.
 */
export class BoundedProcesses {
  private readonly children = new Set<Running>()
  private disposed = false

  async run(cli: CliCommand, args: readonly string[], options: BoundedRun): Promise<BoundedEnd> {
    if (this.disposed) return { kind: 'killed' }
    // stopProcessTree stops a process group on macOS, so the child must lead one there.
    const child = spawnProcess(...cliArgv(cli, args), {
      env: options.env,
      stdio: ['ignore', 'pipe', 'pipe'],
      detached: true
    })
    const ended = Promise.withResolvers<BoundedEnd | 'deadline'>()
    const closed = new Promise<void>((resolve) =>
      child.once('close', (code: number | null) => {
        ended.resolve(code === null ? { kind: 'killed' } : { kind: 'exit', code })
        resolve()
      })
    )
    const running = { child, startedAt: Date.now(), closed }
    this.children.add(running)
    if (options.onStdout) child.stdout.on('data', options.onStdout)
    if (options.onStderr) child.stderr.on('data', options.onStderr)
    child.once('error', (error) => ended.resolve({ kind: 'error', message: messageOf(error) }))
    const timer = setTimeout(() => ended.resolve('deadline'), options.deadlineMs)
    const end = await ended.promise
    clearTimeout(timer)
    if (end !== 'deadline') {
      this.children.delete(running)
      return end
    }
    try {
      await this.stop(running)
    } catch (error) {
      return { kind: 'deadline', stopError: messageOf(error) }
    }
    return { kind: 'deadline', stopError: null }
  }

  async dispose(): Promise<void> {
    this.disposed = true
    await Promise.all([...this.children].map((running) => this.stop(running)))
  }

  private async stop(running: Running): Promise<void> {
    await stopProcessTree(running.child, running.startedAt)
    await running.closed
    this.children.delete(running)
  }
}
