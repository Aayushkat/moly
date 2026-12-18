import { mkdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import { dayOf } from '../../shared/day'
import { t } from '../../renderer/src/strings/t'
import { writeAtomically } from '../atomic-write'
import { codeOf, unlessCode } from '../errno'
import {
  countCommand,
  pruneCommandCounts,
  todayCommandCounts,
  UNKNOWN_COMMAND,
  type CommandStatsData
} from './command-counts'
import type { DispatchedCommand } from './command-registry'
import type { SessionKind } from './session-kind'

export const COMMAND_STATS_FILE = 'command-stats.json'
const count = z.number().int().nonnegative()
const schema = z.object({
  days: z.record(
    z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    z.record(
      z.string(),
      z.object({
        plain: count,
        orchestrator: count,
        planner: count,
        checker: count,
        errors: count,
        refusals: count,
        toolUnavailable: count
      })
    )
  )
})

export class CommandStats {
  private data: CommandStatsData = { days: {} }
  private queue: Promise<unknown> = Promise.resolve()
  private timer?: ReturnType<typeof setTimeout>
  private dirty = false
  private writable = true

  constructor(
    private readonly dir: string,
    private readonly now: () => Date = () => new Date()
  ) {}

  load(): Promise<void> {
    return this.queued(async () => {
      try {
        const text = await unlessCode(
          'ENOENT',
          null,
          readFile(join(this.dir, COMMAND_STATS_FILE), 'utf8')
        )
        this.data = pruneCommandCounts(
          text === null ? { days: {} } : schema.parse(JSON.parse(text)),
          dayOf(this.now())
        )
      } catch (error) {
        this.writable = false
        throw new Error(
          t('comms.statsLoadFailed', {
            code:
              error instanceof z.ZodError || error instanceof SyntaxError
                ? 'invalid'
                : codeOf(error)
          }),
          { cause: error }
        )
      }
    })
  }

  record(event: DispatchedCommand, kind: SessionKind): void {
    this.data = countCommand(
      this.data,
      dayOf(this.now()),
      event.known ? event.name : UNKNOWN_COMMAND,
      kind,
      event.outcome,
      event.refused
    )
    this.dirty = true
    if (!this.timer) {
      this.timer = setTimeout(() => {
        void this.flush()
      }, 5_000)
      this.timer.unref()
    }
  }

  today(): ReturnType<typeof todayCommandCounts> {
    return todayCommandCounts(this.data, dayOf(this.now()))
  }

  flush(): Promise<void> {
    clearTimeout(this.timer)
    this.timer = undefined
    return this.queued(async () => {
      if (!this.dirty || !this.writable) return
      this.data = pruneCommandCounts(this.data, dayOf(this.now()))
      const snapshot = this.data
      try {
        await mkdir(this.dir, { recursive: true, mode: 0o700 })
        await writeAtomically(join(this.dir, COMMAND_STATS_FILE), JSON.stringify(snapshot))
        if (this.data === snapshot) this.dirty = false
      } catch (error) {
        console.error('Writing command counts failed', error)
      }
    })
  }

  private queued<T>(run: () => Promise<T>): Promise<T> {
    const next = this.queue.then(run, run)
    this.queue = next.catch(() => undefined)
    return next
  }
}
