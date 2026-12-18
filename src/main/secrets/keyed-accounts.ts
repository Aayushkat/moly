import { clearAccountAssignments } from '../../shared/overrides'
import type { AppState } from '../../shared/types'
import { t, type StringKey } from '../../renderer/src/strings/t'
import { HEADER_SECRET_ACCOUNT } from '../identity'
import type { StateStore } from '../store'
import { writeSecret, deleteSecret } from './owned'

type KeyedField = 'linearAccounts' | 'jiraAccounts'

export interface KeyedAccountDeps {
  store: StateStore
  refreshIdentities: () => void
  write?: typeof writeSecret
  delete?: typeof deleteSecret
}

interface Messages {
  unknown: StringKey
  saveFailed: StringKey
  cleanupFailed: StringKey
}

// Accounts whose secret Moly keeps under its own Keychain ref: every change runs one at a time,
// and the state and the Keychain never disagree after a failed save or removal.
export class KeyedAccounts {
  private pending: Promise<unknown> = Promise.resolve()

  constructor(
    private readonly d: KeyedAccountDeps,
    private readonly field: KeyedField,
    private readonly messages: Messages
  ) {}

  serial(run: () => Promise<AppState>): Promise<AppState> {
    const operation = this.pending.then(run)
    this.pending = operation.catch(() => undefined)
    return operation
  }

  async deleteSecrets(refs: Iterable<string>): Promise<boolean> {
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

  private drop(state: AppState, id: string): void {
    const list = state[this.field]
    const at = list.findIndex((account) => account.id === id)
    if (at >= 0) list.splice(at, 1)
  }

  // insert puts the account, holding secretRef, into the state.
  async save(
    id: string,
    secretRef: string,
    secret: string,
    insert: (state: AppState) => void
  ): Promise<AppState> {
    try {
      await (this.d.write ?? writeSecret)(secretRef, HEADER_SECRET_ACCOUNT, secret)
      this.d.store.update(insert)
      await this.d.store.flush()
    } catch {
      this.d.store.update((state) => this.drop(state, id))
      const [, cleanup] = await Promise.allSettled([
        this.d.store.flush(),
        this.deleteSecrets([secretRef])
      ])
      const cleanupFailed = cleanup.status === 'fulfilled' && cleanup.value
      throw new Error(t(cleanupFailed ? this.messages.cleanupFailed : this.messages.saveFailed))
    }
    return this.d.store.get()
  }

  remove(id: string): Promise<AppState> {
    return this.serial(async () => {
      const account = this.d.store.get()[this.field].find((account) => account.id === id)
      if (!account) throw new Error(t(this.messages.unknown))
      try {
        await (this.d.delete ?? deleteSecret)(account.secretRef, HEADER_SECRET_ACCOUNT)
      } catch {
        throw new Error(t(this.messages.cleanupFailed))
      }
      this.d.store.update((state) => {
        this.drop(state, id)
        clearAccountAssignments(state, id)
      })
      this.d.refreshIdentities()
      await this.d.store.flush()
      return this.d.store.get()
    })
  }
}
