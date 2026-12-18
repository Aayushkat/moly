import { FALLBACK_COMMIT_AUTHOR, type CommitAuthor, type Space } from '../../../shared/types'
import { COMMIT_FIELDS, type CommitEdits } from '../commit-changes'
import { t } from '../strings/t'

function hint(space: Space, author: CommitAuthor | null): string {
  if (space.identity.commitName || space.identity.commitEmail)
    return t('project.commitFromSpace', { space: space.name })
  if (author?.name || author?.email) return t('project.commitFromGit', { space: space.name })
  return t('project.commitFallback', { name: FALLBACK_COMMIT_AUTHOR.name, space: space.name })
}

export function CommitAuthorFields({
  space,
  author,
  edits,
  disabled,
  onEdit
}: {
  space: Space
  author: CommitAuthor | null
  edits: CommitEdits
  disabled: boolean
  onEdit: (edits: CommitEdits) => void
}): React.JSX.Element {
  return (
    <div
      role="group"
      aria-label={t('project.commitTitle')}
      className="grid gap-2.5 border-t border-line pt-3"
    >
      <p className="text-xs font-semibold">
        {t('project.commitTitle')}{' '}
        <span className="font-normal text-muted">· {t('project.commitOptional')}</span>
      </p>
      <div className="grid grid-cols-2 gap-2">
        {COMMIT_FIELDS.map(([key, field]) => (
          <label key={key} className="field">
            {t(`project.${key}`)}
            <input
              className="input"
              disabled={disabled}
              value={edits[key] ?? space.identity[key] ?? ''}
              placeholder={author?.[field] ?? FALLBACK_COMMIT_AUTHOR[field]}
              onChange={(event) => onEdit({ ...edits, [key]: event.target.value })}
            />
          </label>
        ))}
      </div>
      <p className="text-xs text-muted">{hint(space, author)}</p>
    </div>
  )
}
