import { constants } from 'node:fs'
import { mkdir, open, readFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { archiveBytes, archiveLine, eventDay } from '../../shared/orchestrator/archive'
import type { OrchestratorEvent, OrchestratorState } from '../../shared/orchestrator/state'
import { t } from '../../renderer/src/strings/t'
import { writeAtomically } from '../atomic-write'
import { codeOf } from '../errno'
import { stamped } from '../written-by'
import { parseEvent } from './schema'

// One write at a time, each of the latest state saved; the file is replaced whole or not at all.
// Events that left the log are appended to the archive first, at the offset the saved state
// accounts for, so a write cut short or repeated never doubles or loses an event.
export class OrchestratorFile {
  private saving: Promise<void> = Promise.resolve()
  private pending: OrchestratorState | null = null
  private dropped: OrchestratorEvent[] = []
  private failure: Error | null = null

  constructor(
    private readonly path: string,
    private readonly archivePath: string,
    private readonly failed: (error: Error) => void
  ) {}

  save(state: OrchestratorState, dropped: readonly OrchestratorEvent[] = []): void {
    const queued = this.pending !== null
    this.pending = state
    this.dropped.push(...dropped)
    if (!queued) this.saving = this.saving.then(() => this.writePending())
  }

  // Resolves once every save so far is in the file; rejects while the last write failed.
  async flush(): Promise<void> {
    await this.saving
    if (this.failure) throw this.failure
  }

  // The archived events of one day, from the part of the archive the saved state accounts for.
  async archivedDay(day: string, bytes: number): Promise<OrchestratorEvent[]> {
    await this.flush()
    if (bytes === 0) return []
    let text: string
    try {
      text = (await readFile(this.archivePath)).subarray(0, bytes).toString('utf8')
    } catch (error) {
      throw this.unreadable(codeOf(error))
    }
    const events: OrchestratorEvent[] = []
    for (const line of text.split('\n')) {
      if (line === '') continue
      const parsed = parseLine(line)
      if (!parsed) throw this.unreadable(t('errors.orchestrator.archiveLine'))
      if (eventDay(parsed) === day) events.push(parsed)
    }
    return events
  }

  private unreadable(reason: string): Error {
    return new Error(t('errors.orchestrator.archiveUnreadable', { path: this.archivePath, reason }))
  }

  private async writePending(): Promise<void> {
    const state = this.pending
    const dropped = this.dropped
    this.pending = null
    this.dropped = []
    if (state === null) return
    try {
      await mkdir(dirname(this.path), { recursive: true, mode: 0o700 })
      if (dropped.length > 0)
        await appendArchive(this.archivePath, dropped, state.archive.bytes - archiveBytes(dropped))
      await writeAtomically(this.path, JSON.stringify(stamped(state), null, 2))
      this.failure = null
    } catch (error) {
      this.dropped = [...dropped, ...this.dropped]
      this.failure = new Error(
        t('errors.orchestrator.saveFailed', { path: this.path, code: codeOf(error) }),
        { cause: error }
      )
      this.failed(this.failure)
    }
  }
}

function parseLine(line: string): OrchestratorEvent | null {
  try {
    return parseEvent(JSON.parse(line))
  } catch {
    return null
  }
}

// Writes the events at the offset the saved state ends at, cutting off whatever an earlier,
// unfinished write left beyond it.
async function appendArchive(
  path: string,
  events: readonly OrchestratorEvent[],
  offset: number
): Promise<void> {
  const handle = await open(path, constants.O_RDWR | constants.O_CREAT, 0o600)
  try {
    const { size } = await handle.stat()
    const at = Math.min(size, offset)
    await handle.truncate(at)
    await handle.write(events.map(archiveLine).join(''), at)
    await handle.sync()
  } finally {
    await handle.close()
  }
}
