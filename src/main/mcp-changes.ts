import { isDeepStrictEqual } from 'node:util'
import type { AppState, McpOverlay, McpServerConfig } from '../shared/types'
import { t } from '../renderer/src/strings/t'
import { mcpCredentials, unusedCredentials, type McpCredential } from './identity'
import { writeSecret, deleteSecret } from './secrets/owned'
import type { StateStore } from './store'

export type McpChange = (draft: AppState, write: typeof writeSecret) => Promise<unknown> | void

// The app's server list and every space's and project's choice of servers, keyed by owner id.
interface McpSettings {
  servers: McpServerConfig[]
  spaces: Record<string, string[]>
  projects: Record<string, McpOverlay | null>
}

function mcpSettings(state: AppState): McpSettings {
  return structuredClone({
    servers: state.mcpServers,
    spaces: Object.fromEntries(state.spaces.map(({ id, mcpServerIds }) => [id, mcpServerIds])),
    projects: Object.fromEntries(
      state.projects.map(({ id, overrides }) => [id, overrides.mcpOverlay ?? null])
    )
  })
}

// Spaces and projects created or deleted meanwhile keep what they have.
function applyMcpSettings(state: AppState, settings: McpSettings): void {
  const copy = structuredClone(settings)
  state.mcpServers = copy.servers
  for (const space of state.spaces) {
    if (Object.hasOwn(copy.spaces, space.id)) space.mcpServerIds = copy.spaces[space.id]
  }
  for (const project of state.projects) {
    if (!Object.hasOwn(copy.projects, project.id)) continue
    const overlay = copy.projects[project.id]
    if (overlay) project.overrides.mcpOverlay = overlay
    else delete project.overrides.mcpOverlay
  }
}

function holdsMcpSettings(state: AppState, settings: McpSettings): boolean {
  const expected = structuredClone(state)
  applyMcpSettings(expected, settings)
  return isDeepStrictEqual(mcpSettings(state), mcpSettings(expected))
}

export class McpChanges {
  private pending: Promise<unknown> = Promise.resolve()

  constructor(private readonly deps: { store: StateStore; refreshIdentities: () => void }) {}

  change(fn: McpChange): Promise<AppState> {
    const { store, refreshIdentities } = this.deps
    const operation = this.pending.then(async () => {
      const draft = store.get()
      const previous = mcpSettings(draft)
      const before = mcpCredentials(previous.servers)
      const staged: McpCredential[] = []
      let committed: McpSettings | undefined
      const errors: unknown[] = []
      try {
        await fn(draft, async (service, account, value) => {
          staged.push({ service, account })
          await writeSecret(service, account, value)
        })
        const next = mcpSettings(draft)
        committed = next
        store.update((latest) => applyMcpSettings(latest, next))
      } catch (error) {
        errors.push(error)
      }
      // Credentials are retired only once the file names their replacements.
      try {
        await store.flush()
      } catch (error) {
        errors.push(error)
        try {
          store.update((latest) => applyMcpSettings(latest, previous))
        } catch (failure) {
          errors.push(failure)
        }
      }
      const state = store.get()
      // A subscriber can throw after the commit has already succeeded.
      const saved = committed !== undefined && holdsMcpSettings(state, committed)
      if (saved) refreshIdentities()
      const failed = await deleteCredentials(
        unusedCredentials([...before, ...staged], mcpCredentials(state.mcpServers))
      )
      if (failed.length > 0) {
        throw new Error(
          t(saved ? 'errors.mcp.cleanupFailed' : 'errors.mcp.rollbackCleanupFailed'),
          {
            cause: new AggregateError([...errors, ...failed])
          }
        )
      }
      if (errors.length > 0) throw errors[0]
      return state
    })
    // Each caller receives its rejection; a failed write must not block the next edit.
    this.pending = operation.catch(() => {})
    return operation
  }
}

async function deleteCredentials(items: McpCredential[]): Promise<unknown[]> {
  const results = await Promise.allSettled(
    items.map(({ service, account }) => deleteSecret(service, account))
  )
  return results.flatMap((result) => (result.status === 'rejected' ? [result.reason] : []))
}
