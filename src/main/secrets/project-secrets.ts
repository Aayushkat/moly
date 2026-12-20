import type { AppState, ProjectSecret, ProjectSecretStatus } from '../../shared/types'
import { byId } from '../../shared/by-id'
import { messageOf } from '../../shared/errors'
import { LocalizedError } from '../../shared/localized-error'
import { t } from '../../renderer/src/strings/t'
import type { StateStore } from '../store'
import { deleteSecret, readSecret, secretRefusal, writeSecret } from './owned'
import { secretNameRefusal, secretValueRefusal } from './project-secret-rules'

export const projectSecretService = (projectId: string): string =>
  `molylab:project-secret:${projectId}`

interface ProjectSecretDeps {
  store: StateStore
  refreshIdentities: () => void
}

// The names live in the project, each value only in Moly's secret store under the name. Every
// change runs one at a time. A name is in the state file before its value is written and leaves it
// only after the value is deleted, so a value is never left in the store without a name that
// removes it. No value is ever returned, logged or put into an error.
export class ProjectSecrets {
  private pending: Promise<unknown> = Promise.resolve()

  constructor(private readonly d: ProjectSecretDeps) {}

  private serial<T>(run: () => Promise<T>): Promise<T> {
    const operation = this.pending.then(run)
    this.pending = operation.catch(() => undefined)
    return operation
  }

  private secrets(projectId: string): ProjectSecret[] {
    return byId(this.d.store.get().projects, projectId, 'project').secrets
  }

  /** Why saving this name, and this value when given, would be refused now; null when it would not. */
  refusal(projectId: string, name: string, value?: string): LocalizedError | null {
    const nameRefusal = secretNameRefusal(name)
    if (nameRefusal) return new LocalizedError(nameRefusal, { name })
    const known = this.known(projectId, name)
    if (known && known.name !== name)
      return new LocalizedError('projectSecrets.nameTaken', { name: known.name })
    if (value === undefined) return null
    const valueRefusal =
      secretValueRefusal(value) ?? secretRefusal(projectSecretService(projectId), name, value)
    return valueRefusal ? new LocalizedError(valueRefusal) : null
  }

  private known(projectId: string, name: string): ProjectSecret | undefined {
    return this.secrets(projectId).find(
      (secret) => secret.name.toUpperCase() === name.toUpperCase()
    )
  }

  save(projectId: string, name: string, value: string): Promise<AppState> {
    return this.serial(async () => {
      const refusal = this.refusal(projectId, name, value)
      if (refusal) throw refusal
      const known = this.known(projectId, name)
      const service = projectSecretService(projectId)
      if (!known) await this.recordName(projectId, name)
      try {
        await writeSecret(service, name, value)
      } catch (error) {
        const reasons = [messageOf(error)]
        if (!known) {
          this.d.store.update((draft) => dropName(draft, projectId, name))
          await this.d.store.flush().catch((failure: unknown) => reasons.push(messageOf(failure)))
        }
        throw new Error(t('projectSecrets.saveFailed', { name, reason: reasons.join('; ') }), {
          cause: error
        })
      }
      if (known)
        this.d.store.update((draft) => {
          const current = byId(draft.projects, projectId, 'project').secrets.find(
            (secret) => secret.name === name
          )
          if (current) current.revision += 1
        })
      this.d.refreshIdentities()
      await this.d.store.flush()
      return this.d.store.get()
    })
  }

  private async recordName(projectId: string, name: string): Promise<void> {
    this.d.store.update((draft) => {
      byId(draft.projects, projectId, 'project').secrets.push({ name, revision: 1 })
    })
    try {
      await this.d.store.flush()
    } catch (error) {
      this.d.store.update((draft) => dropName(draft, projectId, name))
      throw error
    }
  }

  remove(projectId: string, name: string): Promise<AppState> {
    return this.serial(async () => {
      if (!this.secrets(projectId).some((secret) => secret.name === name))
        throw new Error(t('projectSecrets.unknown', { name }))
      try {
        await deleteSecret(projectSecretService(projectId), name)
      } catch (error) {
        throw new Error(t('projectSecrets.removeFailed', { name, reason: messageOf(error) }), {
          cause: error
        })
      }
      this.d.store.update((draft) => dropName(draft, projectId, name))
      this.d.refreshIdentities()
      await this.d.store.flush()
      return this.d.store.get()
    })
  }

  // Reads each value only to tell whether it is there; the value never leaves this function.
  status(projectId: string): Promise<ProjectSecretStatus[]> {
    return this.serial(async () => {
      const service = projectSecretService(projectId)
      const statuses: ProjectSecretStatus[] = []
      for (const { name } of this.secrets(projectId)) {
        try {
          const value = await readSecret(service, name)
          statuses.push({ name, status: value ? 'set' : 'missing' })
        } catch {
          statuses.push({ name, status: 'unreadable' })
        }
      }
      return statuses
    })
  }

  /**
   * Deletes every value of the projects, then runs drop, which takes the projects out of the state.
   * When a value cannot be deleted or drop refuses, the projects stay with the names whose values
   * are still there, so deleting again finishes.
   */
  forgetProjects(projectIds: ReadonlySet<string>, drop: () => void): Promise<void> {
    return this.serial(async () => {
      const failures: string[] = []
      const deleted: Array<[projectId: string, name: string]> = []
      const projects = this.d.store.get().projects.filter(({ id }) => projectIds.has(id))
      for (const project of projects) {
        for (const { name } of project.secrets) {
          try {
            await deleteSecret(projectSecretService(project.id), name)
            deleted.push([project.id, name])
          } catch (error) {
            failures.push(
              t('errors.delete.secretFailed', {
                project: project.name,
                name,
                reason: messageOf(error)
              })
            )
          }
        }
      }
      if (failures.length === 0) {
        try {
          drop()
          return
        } catch (error) {
          failures.push(messageOf(error))
          // Nothing failed above, so every listed value is gone.
          for (const { name: project, secrets } of projects)
            if (secrets.length > 0)
              failures.push(
                t('errors.delete.secretsDeleted', {
                  project,
                  names: secrets.map(({ name }) => name).join(', ')
                })
              )
        }
      }
      this.d.store.update((draft) => {
        for (const [projectId, name] of deleted) dropName(draft, projectId, name)
      })
      await this.d.store.flush().catch((error: unknown) => failures.push(messageOf(error)))
      throw new Error(failures.join('\n'))
    })
  }
}

function dropName(state: AppState, projectId: string, name: string): void {
  const project = byId(state.projects, projectId, 'project')
  project.secrets = project.secrets.filter((secret) => secret.name !== name)
}
