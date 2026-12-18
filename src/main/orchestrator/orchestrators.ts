import { readFileSync, statSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { messageOf } from '../../shared/errors'
import { restoredArchive } from '../../shared/orchestrator/archive'
import { reduceWithArchive } from '../../shared/orchestrator/reducer'
import {
  boardHasWork,
  newOrchestrator,
  type OrchestratorEvent,
  type OrchestratorState
} from '../../shared/orchestrator/state'
import type { AgentKind } from '../../shared/types'
import { t } from '../../renderer/src/strings/t'
import { renameHeldSync } from '../busy-file'
import { fileFailed, hasCode } from '../errno'
import { OrchestratorFile } from './orchestrator-file'
import { parseEvent, parseOrchestrator } from './schema'

interface Deps {
  dir: string
  // The agents with an account in the project's space, which a new orchestrator builds and plans on.
  agentsOf: (projectId: string) => AgentKind[]
  report: (message: string) => void
  // Whether the project's space has a Linear connection; a new orchestrator takes tickets only then, else only what it is given.
  linearConnected: (projectId: string) => boolean
  changed: (state: OrchestratorState) => void
}

interface Entry {
  state: OrchestratorState
  file: OrchestratorFile
}

// The id names the project's file, so it may not reach outside the folder.
const PLAIN_ID = /^[A-Za-z0-9-]+$/

// One orchestrator per project, each kept in its own file.
export class Orchestrators {
  private readonly entries = new Map<string, Entry>()

  constructor(private readonly d: Deps) {}

  // Gives each project without an orchestrator the one its file holds, or a new one.
  reconcile(projectIds: readonly string[]): void {
    for (const projectId of projectIds) {
      if (this.entries.has(projectId)) continue
      try {
        this.entries.set(projectId, this.load(projectId))
      } catch (error) {
        this.d.report(messageOf(error))
      }
    }
  }

  all(): OrchestratorState[] {
    return [...this.entries.values()].map(({ state }) => structuredClone(state))
  }

  // Whether the project has an orchestrator that can act; a read-only board is shown and nothing more.
  canAct(projectId: string): boolean {
    const entry = this.entries.get(projectId)
    return entry !== undefined && !entry.state.readOnly
  }

  recordedSession(projectId: string): string | null {
    return this.entries.get(projectId)?.state.sessionId ?? null
  }

  get(projectId: string): OrchestratorState {
    return structuredClone(this.entry(projectId).state)
  }

  dispatch(projectId: string, event: OrchestratorEvent): OrchestratorState {
    const entry = this.writable(projectId)
    const parsed = parseEvent(event)
    if (!parsed) throw new Error(t('errors.orchestrator.invalidEvent'))
    const { state, dropped } = reduceWithArchive(entry.state, parsed)
    entry.state = state
    this.publish(entry, dropped)
    return structuredClone(entry.state)
  }

  // Brings the set-aside board back in place of the empty one.
  async restore(projectId: string): Promise<void> {
    const entry = this.writable(projectId)
    await entry.file.flush()
    const { setAside } = entry.state
    if (!setAside) throw new Error(t('errors.orchestrator.nothingSetAside'))
    if (boardHasWork(entry.state)) throw new Error(t('errors.orchestrator.restoreBusy'))
    const own =
      dirname(setAside.path) === this.d.dir &&
      basename(setAside.path).startsWith(`${projectId}.json.corrupt-`)
    const text = own ? readIfPresent(setAside.path) : null
    if (text === null)
      throw new Error(t('errors.orchestrator.restoreMissing', { path: setAside.path }))
    const parsed = parseOrchestrator(text, projectId)
    if ('newer' in parsed) throw new Error(t('errors.orchestrator.olderThanData'))
    if (!parsed.ok)
      throw new Error(t('errors.orchestrator.restoreUnreadable', { reason: parsed.reason }))
    entry.state = {
      ...parsed.state,
      sessionId: entry.state.sessionId ?? parsed.state.sessionId,
      archive: restoredArchive(parsed.state.archive, entry.state.archive, parsed.dropped)
    }
    delete entry.state.setAside
    this.publish(entry, parsed.dropped)
    await entry.file.flush()
  }

  // The author keeps the empty board; the set-aside file stays on disk.
  startOver(projectId: string): void {
    const entry = this.writable(projectId)
    if (!entry.state.setAside) throw new Error(t('errors.orchestrator.nothingSetAside'))
    delete entry.state.setAside
    this.publish(entry)
  }

  // Read on demand: the archive can be large and nothing else needs it.
  async archivedDay(projectId: string, day: string): Promise<OrchestratorEvent[]> {
    const entry = this.entry(projectId)
    return entry.file.archivedDay(day, entry.state.archive.bytes)
  }

  async flush(): Promise<void> {
    await Promise.all([...this.entries.values()].map(({ file }) => file.flush()))
  }

  private publish(entry: Entry, dropped: readonly OrchestratorEvent[] = []): void {
    entry.file.save(entry.state, dropped)
    this.d.changed(structuredClone(entry.state))
  }

  private writable(projectId: string): Entry {
    const entry = this.entry(projectId)
    if (entry.state.readOnly) throw new Error(t('errors.orchestrator.olderThanData'))
    return entry
  }

  private entry(projectId: string): Entry {
    const entry = this.entries.get(projectId)
    if (!entry) throw new Error(t('errors.unknown.orchestrator', { id: projectId }))
    return entry
  }

  private load(projectId: string): Entry {
    if (!PLAIN_ID.test(projectId))
      throw new Error(t('errors.orchestrator.projectId', { id: projectId }))
    const path = join(this.d.dir, `${projectId}.json`)
    const archivePath = join(this.d.dir, `${projectId}.archive.jsonl`)
    const file = new OrchestratorFile(path, archivePath, (error) => this.d.report(error.message))
    const text = readIfPresent(path)
    const parsed = text === null ? null : parseOrchestrator(text, projectId)
    if (parsed?.ok) {
      if (parsed.migrated) file.save(parsed.state, parsed.dropped)
      return { state: parsed.state, file }
    }
    const state = newOrchestrator(projectId, this.d.agentsOf(projectId), {
      linearConnected: this.d.linearConnected(projectId)
    })
    state.archive.bytes = sizeOf(archivePath)
    if (parsed && 'newer' in parsed) {
      state.readOnly = true
      return { state, file }
    }
    if (parsed) {
      const aside = `${path}.corrupt-${Date.now()}`
      renameHeldSync(path, aside)
      state.setAside = { path: aside, reason: parsed.reason }
      this.d.report(t('errors.orchestrator.recovered', { path: aside, reason: parsed.reason }))
    }
    file.save(state)
    return { state, file }
  }
}

function readIfPresent(path: string): string | null {
  try {
    return readFileSync(path, 'utf8')
  } catch (error) {
    if (hasCode(error, 'ENOENT')) return null
    throw fileFailed(path, error)
  }
}

// A new board starts after whatever archive the project already has, so nothing archived is overwritten.
function sizeOf(path: string): number {
  try {
    return statSync(path).size
  } catch (error) {
    if (hasCode(error, 'ENOENT')) return 0
    throw fileFailed(path, error)
  }
}
