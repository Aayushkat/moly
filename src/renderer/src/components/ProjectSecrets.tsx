import { CircleMinus, Plus, Trash } from 'lucide-react'
import { useState } from 'react'
import type { Project, ProjectSecretStatus } from '../../../shared/types'
import { errorMessage } from '../format'
import { t } from '../strings/t'
import { ErrorLine } from './ErrorLine'
import { SecretForm } from './SecretForm'
import { Presence, StatusPresence } from './SecretPresence'
import { Section } from './Section'

type Result = ProjectSecretStatus['status']
type Editing =
  { kind: 'add' } | { kind: 'replace'; name: string } | { kind: 'remove'; name: string }

// Keychain is read only when the author presses Test, so each row says "not tested" until then.
export function ProjectSecrets({ project }: { project: Project }): React.JSX.Element {
  const [results, setResults] = useState<Record<string, Result>>({})
  const [working, setWorking] = useState<'test' | 'save' | 'remove' | null>(null)
  const [tested, setTested] = useState(false)
  const [editing, setEditing] = useState<Editing | null>(null)
  const [error, setError] = useState<string | null>(null)
  const testing = working === 'test'

  const test = async (): Promise<void> => {
    setWorking('test')
    setError(null)
    try {
      const statuses = await window.moly.projectSecretStatus(project.id)
      setResults(Object.fromEntries(statuses.map(({ name, status }) => [name, status])))
      setTested(true)
    } catch (failure) {
      setError(t('projectSecrets.testFailed', { reason: errorMessage(failure) }))
    } finally {
      setWorking(null)
    }
  }
  const save = async (name: string, value: string): Promise<void> => {
    setWorking('save')
    try {
      await window.moly.saveProjectSecret(project.id, name, value)
      setResults((current) => ({ ...current, [name]: 'set' }))
      setTested(false)
      setEditing(null)
    } finally {
      setWorking(null)
    }
  }
  const add = async (name: string, value: string): Promise<void> => {
    if (project.secrets.some((secret) => secret.name === name))
      throw new Error(t('projectSecrets.nameTaken', { name }))
    await save(name, value)
  }
  const remove = async (name: string): Promise<void> => {
    setWorking('remove')
    setError(null)
    try {
      await window.moly.removeProjectSecret(project.id, name)
      setTested(false)
      setEditing(null)
    } catch (failure) {
      setError(errorMessage(failure))
    } finally {
      setWorking(null)
    }
  }
  const startEditing = (next: Editing): void => {
    setError(null)
    setEditing(next)
  }

  return (
    <Section
      title={t('projectSecrets.title')}
      lead={t('projectSecrets.lead')}
      action={
        <div className="flex gap-1.5">
          <button
            type="button"
            className="btn"
            disabled={working !== null || project.secrets.length === 0}
            onClick={() => void test()}
          >
            {testing ? t('projectSecrets.testing') : t('projectSecrets.test')}
          </button>
          <button
            type="button"
            className="btn"
            disabled={working !== null}
            onClick={() => startEditing({ kind: 'add' })}
          >
            <Plus aria-hidden="true" />
            {t('projectSecrets.add')}
          </button>
        </div>
      }
    >
      <div className="w-full">
        {project.secrets.length === 0 && editing?.kind !== 'add' && (
          <p className="rounded-md border border-dashed border-line-strong p-3.5 text-center text-xs text-muted">
            {t('projectSecrets.empty')}
          </p>
        )}
        {project.secrets.map(({ name }) => {
          const result = results[name]
          const missing = result === 'missing'
          return (
            <div
              key={name}
              role="group"
              aria-label={name}
              className="border-b border-line last:border-b-0"
            >
              <div className="flex min-h-10 items-center gap-2">
                <span className="min-w-0 py-1.5 font-mono text-xs break-all">{name}</span>
                <span className="ml-auto text-xs">
                  {testing ? (
                    <StatusPresence status="checking" />
                  ) : result === undefined ? (
                    <Presence icon={CircleMinus}>{t('projectSecrets.notTested')}</Presence>
                  ) : (
                    <StatusPresence status={result} />
                  )}
                </span>
                <div className="flex gap-0.5">
                  <button
                    type="button"
                    className="btn btn-ghost"
                    disabled={working !== null}
                    aria-label={t(
                      missing ? 'projectSecrets.setValueFor' : 'projectSecrets.replaceName',
                      { name }
                    )}
                    onClick={() => startEditing({ kind: 'replace', name })}
                  >
                    {t(missing ? 'projectSecrets.setValue' : 'projectSecrets.replace')}
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost"
                    disabled={working !== null}
                    aria-label={t('projectSecrets.removeName', { name })}
                    onClick={() => startEditing({ kind: 'remove', name })}
                  >
                    {t('common.remove')}
                  </button>
                </div>
              </div>
              {editing?.kind === 'replace' && editing.name === name && (
                <SecretForm name={name} onSave={save} onCancel={() => setEditing(null)} />
              )}
              {editing?.kind === 'remove' && editing.name === name && (
                <div className="my-1 flex items-center gap-2 rounded-md border border-line-strong bg-bg-well px-3 py-2 text-xs">
                  <span>{t('projectSecrets.removeAsk', { name })}</span>
                  <span className="flex-1" />
                  <button type="button" className="btn" onClick={() => setEditing(null)}>
                    {t('common.cancel')}
                  </button>
                  <button
                    type="button"
                    className="btn btn-danger"
                    disabled={working !== null}
                    onClick={() => void remove(name)}
                  >
                    <Trash aria-hidden="true" />
                    {t('common.remove')}
                  </button>
                </div>
              )}
            </div>
          )
        })}
        {editing?.kind === 'add' && <SecretForm onSave={add} onCancel={() => setEditing(null)} />}
      </div>
      {error && <ErrorLine>{error}</ErrorLine>}
      {tested && !testing && <p className="text-xs text-muted">{t('projectSecrets.tested')}</p>}
    </Section>
  )
}
