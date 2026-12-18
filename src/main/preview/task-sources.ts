import { realpath } from 'node:fs/promises'
import type { Task } from '../../shared/types'
import { listWorktreeFiles, readBoundedInWorktree } from '../worktree-fs'
import type { PageElement } from './picker/page-events'
import { SOURCE_FETCH, createSourceFetch, tooLarge, type SourceFetch } from './source-fetch'
import { locateSource, type LocateResult } from './source-locator'

// Fatal decoding keeps string equality equal to byte equality.
const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })

function decode(bytes: Buffer): string | null {
  try {
    return utf8.decode(bytes)
  } catch {
    return null
  }
}

// A file that cannot be read safely (a symlink, an unsafe parent) is not a match; one over the
// download limit stops the lookup, as an oversized download does.
async function readSource(worktree: string, file: string): Promise<string | null> {
  const bytes = await readBoundedInWorktree(worktree, file, SOURCE_FETCH.maxBytes).catch(() => null)
  if (bytes === 'tooLarge') throw tooLarge(file)
  return bytes === null ? null : decode(bytes)
}

export class TaskSources {
  private readonly fetches = new Map<string, SourceFetch>()
  // Only while in flight: the worktree changes between lookups.
  private readonly listings = new Map<string, Promise<string[]>>()

  constructor(
    private readonly deps: {
      task: (sessionId: string) => Task
      gitEnv: (projectId: string) => Promise<NodeJS.ProcessEnv>
      pageUrl: (sessionId: string) => string | null
    }
  ) {}

  async locate(
    sessionId: string,
    element: PageElement,
    servedFrom: readonly string[]
  ): Promise<LocateResult> {
    const task = this.deps.task(sessionId)
    // Dev servers report real paths, so containment is judged against the real worktree.
    const worktree = await realpath(task.worktreePath)
    let files: Promise<string[]> | undefined
    return locateSource(
      element.hints,
      { worktree, servedFrom },
      {
        fetchText: (url) => this.fetchFor(sessionId).fetchText(url),
        files: () => (files ??= this.listing(task, worktree)),
        read: (file) => readSource(worktree, file)
      }
    )
  }

  reset(sessionId: string): void {
    this.fetches.get(sessionId)?.clear()
  }

  reconcile(sessionIds: ReadonlySet<string>): void {
    for (const [sessionId, sources] of this.fetches) {
      if (sessionIds.has(sessionId)) continue
      sources.clear()
      this.fetches.delete(sessionId)
    }
  }

  private listing(task: Task, worktree: string): Promise<string[]> {
    let listing = this.listings.get(task.id)
    if (!listing) {
      listing = this.deps
        .gitEnv(task.projectId)
        .then((env) => listWorktreeFiles(worktree, env))
        .finally(() => this.listings.delete(task.id))
      this.listings.set(task.id, listing)
    }
    return listing
  }

  private fetchFor(sessionId: string): SourceFetch {
    let sources = this.fetches.get(sessionId)
    if (!sources) {
      sources = createSourceFetch(
        () => URL.parse(this.deps.pageUrl(sessionId) ?? '')?.origin ?? null
      )
      this.fetches.set(sessionId, sources)
    }
    return sources
  }
}
