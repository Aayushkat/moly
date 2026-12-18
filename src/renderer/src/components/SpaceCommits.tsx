import { useState } from 'react'
import type { Space } from '../../../shared/types'
import { errorMessage } from '../format'
import { useSpaceIdentitySave } from '../space-identity-save'
import { t } from '../strings/t'
import { Row, RowGroup } from './SettingRows'

type CommitKey = 'commitName' | 'commitEmail' | 'sshKeyPath'

// A text setting saved when the field is left; a refused value stays in the field to fix.
function CommitField({
  name,
  value,
  mono = false,
  placeholder,
  onSave
}: {
  name: string
  value: string | null
  mono?: boolean
  placeholder?: string
  onSave: (value: string | null) => void
}): React.JSX.Element {
  const [draft, setDraft] = useState({ saved: value, text: value ?? '' })
  if (draft.saved !== value) setDraft({ saved: value, text: value ?? '' })
  return (
    <input
      className={`input w-56 ${mono ? 'num text-xs' : ''}`}
      aria-label={name}
      placeholder={placeholder}
      value={draft.text}
      onChange={(event) => setDraft({ ...draft, text: event.target.value })}
      onBlur={() => {
        const next = draft.text.trim() || null
        if (next !== value) onSave(next)
      }}
      onKeyDown={(event) => {
        if (event.key === 'Enter') {
          event.preventDefault()
          event.currentTarget.blur()
        }
      }}
    />
  )
}

export function SpaceCommits({ space }: { space: Space }): React.JSX.Element {
  const { save, fail, errors } = useSpaceIdentitySave<CommitKey>(space.id)
  const set = (key: CommitKey, value: string | null): void =>
    save(key, (identity) => ({ ...identity, [key]: value }))
  return (
    <RowGroup title={t('spaceCommits.title')}>
      {(['commitName', 'commitEmail'] as const).map((key) => (
        <Row key={key} name={t(`identity.${key}`)}>
          <CommitField
            name={t(`identity.${key}`)}
            value={space.identity[key]}
            placeholder={t('spaceCommits.fromMac')}
            onSave={(value) => set(key, value)}
          />
        </Row>
      ))}
      <Row name={t('spaceCommits.sshKey')}>
        <span className="flex items-center gap-2">
          <CommitField
            name={t('spaceCommits.sshKey')}
            value={space.identity.sshKeyPath}
            mono
            placeholder={t('identity.sshPlaceholder')}
            onSave={(value) => set('sshKeyPath', value)}
          />
          <button
            type="button"
            className="btn"
            onClick={() => {
              window.moly
                .pickSshKey()
                .then((path) => {
                  if (path) set('sshKeyPath', path)
                })
                .catch((failure: unknown) => fail('sshKeyPath', errorMessage(failure)))
            }}
          >
            {t('spaceCommits.choose')}
          </button>
        </span>
      </Row>
      {errors.map(([field, error]) => (
        <p key={field} role="alert" className="px-3.5 py-2.5 text-xs text-st-error">
          {error}
        </p>
      ))}
    </RowGroup>
  )
}
