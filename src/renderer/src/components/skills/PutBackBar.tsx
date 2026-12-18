import { Trash2, X } from 'lucide-react'
import { sizeLabel } from '../../format'
import { t } from '../../strings/t'
import { useAction } from './hooks'

export interface TrashedPack {
  id: string
  packId: string
  name: string
  size: number
}

export function PutBackBar({
  trashed,
  restored,
  dismiss
}: {
  trashed: TrashedPack
  restored: (notice: string | null) => void
  dismiss: () => void
}): React.JSX.Element {
  const { busy, error, run } = useAction()
  return (
    <div className="skills-putback" role="status">
      <Trash2 aria-hidden="true" />
      <span>{t('skills.inTrash', { pack: trashed.name, size: sizeLabel(trashed.size) })}</span>
      {error && (
        <span role="alert" className="skills-putback-error">
          {error}
        </span>
      )}
      <button
        type="button"
        className="btn"
        disabled={busy}
        onClick={() =>
          void run(async () => {
            restored(await window.moly.putBackPack(trashed.id))
          }, 'skills.putBackFailed')
        }
      >
        {t('skills.putBack')}
      </button>
      <button
        type="button"
        className="icon-btn sm"
        aria-label={t('common.dismiss')}
        disabled={busy}
        onClick={dismiss}
      >
        <X aria-hidden="true" />
      </button>
    </div>
  )
}
