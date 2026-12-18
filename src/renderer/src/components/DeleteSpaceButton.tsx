import { Trash2 } from 'lucide-react'
import { useId, useState } from 'react'
import { deletionRefusal } from '../../../shared/deletion'
import type { AppState, Space } from '../../../shared/types'
import { t } from '../strings/t'
import { DeleteDialog } from './DeleteDialog'

export function DeleteSpaceButton({
  state,
  space
}: {
  state: AppState
  space: Space
}): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const refusalId = useId()
  const target = { kind: 'space', id: space.id } as const
  const refusal = deletionRefusal(state, target)
  return (
    <div className="mt-5 grid justify-items-start gap-1.5">
      <button
        type="button"
        className="btn btn-lg text-st-error"
        disabled={refusal !== null}
        aria-describedby={refusal === null ? undefined : refusalId}
        onClick={() => setOpen(true)}
      >
        <Trash2 aria-hidden="true" className="lucide text-st-error" />
        {t('delete.spaceButton')}
      </button>
      {refusal !== null && (
        <p id={refusalId} className="text-xs leading-[18px] text-muted">
          {refusal}
        </p>
      )}
      {open && <DeleteDialog target={target} onClose={() => setOpen(false)} />}
    </div>
  )
}
