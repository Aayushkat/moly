import { useId, useState, type FormEvent } from 'react'
import {
  MAX_SECRET_NAME_CHARS,
  MAX_SECRET_VALUE_CHARS
} from '../../../shared/project-secret-limits'
import { countLabel, errorMessage } from '../format'
import { t } from '../strings/t'
import { ErrorLine } from './ErrorLine'

// The typed value lives only here and leaves with the form once onSave resolves. The main process
// refuses what depends on its own rules (reserved names, repeats); the limits are checked here
// because the IPC guard would answer them with a generic message.
export function SecretForm({
  name,
  onSave,
  onCancel
}: {
  name?: string
  onSave: (name: string, value: string) => Promise<void>
  onCancel: () => void
}): React.JSX.Element {
  const formId = useId()
  const [draftName, setDraftName] = useState('')
  const [value, setValue] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const submit = async (event: FormEvent): Promise<void> => {
    event.preventDefault()
    const secretName = name ?? draftName.trim()
    const refusal =
      secretName.length > MAX_SECRET_NAME_CHARS
        ? t('projectSecrets.badName')
        : value === ''
          ? t('projectSecrets.emptyValue')
          : value.length > MAX_SECRET_VALUE_CHARS
            ? t('projectSecrets.longValue')
            : null
    if (refusal) {
      setError(refusal)
      return
    }
    setBusy(true)
    setError(null)
    try {
      await onSave(secretName, value)
    } catch (failure) {
      setError(errorMessage(failure))
      setBusy(false)
    }
  }
  return (
    <form
      className="my-1 grid w-full gap-2 rounded-md border border-line-strong bg-bg-well p-3"
      onSubmit={(event) => void submit(event)}
    >
      <fieldset disabled={busy} className="grid gap-2">
        {name === undefined && (
          <div className="grid gap-1">
            <label htmlFor={`${formId}-name`} className="text-xs text-muted">
              {t('projectSecrets.name')}
            </label>
            <input
              id={`${formId}-name`}
              autoFocus
              autoComplete="off"
              spellCheck={false}
              className="input font-mono"
              value={draftName}
              onChange={(event) => setDraftName(event.target.value)}
            />
          </div>
        )}
        <div className="grid gap-1">
          <label htmlFor={`${formId}-value`} className="text-xs text-muted">
            {name === undefined
              ? t('projectSecrets.value')
              : t('projectSecrets.newValueFor', { name })}
          </label>
          <input
            id={`${formId}-value`}
            autoFocus={name !== undefined}
            type="password"
            autoComplete="new-password"
            className="input font-mono"
            value={value}
            onChange={(event) => setValue(event.target.value)}
          />
          <span className="text-xs text-muted">
            {t('projectSecrets.valueHint', { max: countLabel(MAX_SECRET_VALUE_CHARS) })}
          </span>
        </div>
        {error && <ErrorLine>{error}</ErrorLine>}
        <div className="flex items-center justify-end gap-1.5">
          {name !== undefined && (
            <span className="mr-auto text-xs text-muted">{t('projectSecrets.restart')}</span>
          )}
          <button type="button" className="btn" onClick={onCancel}>
            {t('common.cancel')}
          </button>
          <button className="btn btn-primary">{t('projectSecrets.save')}</button>
        </div>
      </fieldset>
    </form>
  )
}
