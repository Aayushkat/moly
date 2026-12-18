import { clearAccountAssignments } from '../../shared/overrides'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import type { AppState, LinearAccount, Space } from '../../shared/types'
import { holdsLinearKey, spaceLinearAccount } from '../../shared/linear'
import { t } from '../../renderer/src/strings/t'
import { HEADER_SECRET_ACCOUNT, mcpSecretRefs } from '../identity'
import { removeMcpServer } from '../space-settings'
import { readSecret, writeSecret, deleteSecret } from '../secrets/owned'
import type { StateStore } from '../store'
import {
  linearClient,
  LinearKeyRejected,
  LinearForbidden,
  LinearRefused,
  type LinearClient
} from './api'
import { linearBearerKey, readLinearCredential } from './credentials'

const metadata = z.object({
  viewer: z.object({ email: z.string().min(1) }),
  organization: z.object({ name: z.string().min(1) })
})

function identityError(error: unknown): Error {
  if (error instanceof LinearKeyRejected) return new Error(t('linear.accounts.rejected'))
  if (error instanceof LinearForbidden || error instanceof LinearRefused)
    return new Error(t('linear.accounts.refused'))
  return new Error(t('linear.accounts.failed'))
}

interface Deps {
  report?: (message: string) => void
  store: StateStore
  refreshIdentities: () => void
  read?: typeof readSecret
  write?: typeof writeSecret
  delete?: typeof deleteSecret
  client?: (key: string) => LinearClient
}

export class LinearAccounts {
  private pending: Promise<unknown> = Promise.resolve()
  constructor(private readonly d: Deps) {}

  private serial(run: () => Promise<AppState>): Promise<AppState> {
    const operation = this.pending.then(run)
    this.pending = operation.catch(() => undefined)
    return operation
  }

  private async identity(key: string): Promise<Pick<LinearAccount, 'label' | 'email'>> {
    try {
      const client =
        this.d.client?.(key) ?? linearClient(key, { signal: AbortSignal.timeout(10_000) })
      const data = await client('{ viewer { email } organization { name } }', {}, metadata)
      if (data.organization.name.includes(key) || data.viewer.email.includes(key)) throw new Error()
      return { label: data.organization.name, email: data.viewer.email }
    } catch (error) {
      throw identityError(error)
    }
  }

  add(raw: string): Promise<AppState> {
    return this.serial(async () => {
      const key = linearBearerKey(raw)
      const details = await this.identity(key)
      const id = randomUUID()
      const secretRef = `molylab:linear:${id}`
      try {
        await (this.d.write ?? writeSecret)(secretRef, HEADER_SECRET_ACCOUNT, key)
        this.d.store.update((state) => {
          state.linearAccounts.push({
            id,
            ...details,
            secretRef,
            createdAt: new Date().toISOString()
          })
        })
        await this.d.store.flush()
      } catch {
        this.d.store.update((state) => {
          state.linearAccounts = state.linearAccounts.filter((account) => account.id !== id)
        })
        const rollback = await Promise.allSettled([
          this.d.store.flush(),
          this.deleteSecrets([secretRef])
        ])
        const cleanup = rollback[1]
        if (cleanup.status === 'fulfilled' && cleanup.value)
          throw new Error(t('linear.accounts.cleanupFailed'))
        throw new Error(t('linear.accounts.saveFailed'))
      }
      return this.d.store.get()
    })
  }

  remove(id: string): Promise<AppState> {
    return this.serial(async () => {
      const account = this.d.store.get().linearAccounts.find((account) => account.id === id)
      if (!account) throw new Error(t('errors.identity.linearAccountUnknown'))
      try {
        await (this.d.delete ?? deleteSecret)(account.secretRef, HEADER_SECRET_ACCOUNT)
      } catch {
        throw new Error(t('linear.accounts.cleanupFailed'))
      }
      this.d.store.update((state) => {
        state.linearAccounts = state.linearAccounts.filter((account) => account.id !== id)
        clearAccountAssignments(state, id)
      })
      this.d.refreshIdentities()
      await this.d.store.flush()
      return this.d.store.get()
    })
  }

  refreshMetadata(spaceId: string): Promise<AppState> {
    return this.serial(async () => {
      const state = this.d.store.get()
      const account = spaceLinearAccount(state, spaceId)
      if (!account || account.email !== null) return state
      const key = await readLinearCredential(account.secretRef, this.d.read)
      if (!key) return state
      const details = await this.identity(key)
      this.d.store.update((draft) => {
        const current = draft.linearAccounts.find(({ id }) => id === account.id)
        if (current) Object.assign(current, details)
      })
      await this.d.store.flush()
      return this.d.store.get()
    })
  }

  private async deleteSecrets(refs: Iterable<string>): Promise<boolean> {
    let failed = false
    for (const ref of refs) {
      try {
        await (this.d.delete ?? deleteSecret)(ref, HEADER_SECRET_ACCOUNT)
      } catch {
        failed = true
      }
    }
    return failed
  }

  migrate(): Promise<AppState> {
    return this.serial(async () => {
      const state = this.d.store.get()
      const legacy = state.mcpServers.filter(
        (server) => holdsLinearKey(server) || server.name === 'molylab-linear-signin'
      )
      if (!legacy.length) return state
      const known = new Map<string, LinearAccount>()
      const retired = new Set<string>()
      const written = new Set<string>()
      const skipped = new Set<string>()
      for (const account of state.linearAccounts) {
        try {
          const key = await readLinearCredential(account.secretRef, this.d.read)
          if (key) known.set(key, account)
        } catch {
          // An unreadable existing account must not block unrelated legacy keys.
          continue
        }
      }
      for (const server of legacy) {
        if (server.name === 'molylab-linear-signin') {
          if (server.transport === 'http' && server.headerSecretRef)
            retired.add(server.headerSecretRef)
          if (server.transport === 'stdio')
            for (const ref of Object.values(server.envSecretRefs ?? {})) retired.add(ref)
        } else if (holdsLinearKey(server)) {
          try {
            const key = await readLinearCredential(server.headerSecretRef, this.d.read)
            if (!key) throw new Error()
            let account = known.get(key)
            if (!account) {
              const id = randomUUID()
              account = {
                id,
                label: t('linear.accounts.notChecked'),
                email: null,
                secretRef: `molylab:linear:${id}`,
                createdAt: new Date().toISOString()
              }
              written.add(account.secretRef)
              await (this.d.write ?? writeSecret)(account.secretRef, HEADER_SECRET_ACCOUNT, key)
              state.linearAccounts.push(account)
              known.set(key, account)
            }
            for (const space of spacesUsing(state, server.id))
              space.identity.linearAccountId ??= account.id
            if (server.headerSecretRef !== account.secretRef) retired.add(server.headerSecretRef)
          } catch {
            skipped.add(server.headerSecretRef)
            continue
          }
        }
        removeMcpServer(state, server.id)
      }
      const before = this.d.store.get()
      try {
        this.d.store.update((draft) => {
          draft.linearAccounts = state.linearAccounts
          draft.mcpServers = state.mcpServers
          draft.spaces = state.spaces
          draft.projects = state.projects
        })
        await this.d.store.flush()
      } catch {
        this.d.store.update((draft) => {
          draft.linearAccounts = before.linearAccounts
          draft.mcpServers = before.mcpServers
          draft.spaces = before.spaces
          draft.projects = before.projects
        })
        let rollbackFailed = false
        try {
          await this.d.store.flush()
        } catch {
          rollbackFailed = true
        }
        const cleanupFailed = await this.deleteSecrets(written)
        if (cleanupFailed) this.d.report?.(t('linear.accounts.cleanupFailed'))
        throw new Error(
          t(rollbackFailed ? 'linear.accounts.saveFailed' : 'linear.accounts.migrationFailed')
        )
      }
      const used = new Set(state.linearAccounts.map(({ secretRef }) => secretRef))
      for (const { service } of state.mcpServers.flatMap(mcpSecretRefs)) used.add(service)
      for (const ref of written) if (!used.has(ref)) retired.add(ref)
      const cleanupFailed = await this.deleteSecrets([...retired].filter((ref) => !used.has(ref)))
      if (skipped.size)
        this.d.report?.(t('linear.accounts.migrationSkipped', { count: skipped.size }))
      if (cleanupFailed) this.d.report?.(t('linear.accounts.migrationCleanupFailed'))
      return this.d.store.get()
    })
  }
}

// The spaces whose agents the server reached: switched on in the space or in one of its projects.
function spacesUsing(state: AppState, serverId: string): Space[] {
  const viaProjects = new Set(
    state.projects
      .filter(({ overrides }) => overrides.mcpOverlay?.enabled.includes(serverId))
      .map(({ spaceId }) => spaceId)
  )
  return state.spaces.filter(
    ({ id, mcpServerIds }) => mcpServerIds.includes(serverId) || viaProjects.has(id)
  )
}
