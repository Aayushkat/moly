import { TriangleAlert } from 'lucide-react'
import { sizeLabel } from '../../format'
import { t } from '../../strings/t'
import { useModal } from './hooks'

// Refuses adding a pack or a single skill to a project when it is too big to copy into the
// repository.
export function TooBigDialog({
  name,
  size,
  single,
  space,
  turnOnInSpace,
  pickSingles,
  close
}: {
  name: string
  size: number
  single: boolean
  space: string
  turnOnInSpace: (() => void) | null
  pickSingles: (() => void) | null
  close: () => void
}): React.JSX.Element {
  const modal = useModal(close, false)
  return (
    <dialog {...modal} className="skills-decision skills-add" aria-labelledby="too-big-title">
      <h2 id="too-big-title">
        <TriangleAlert aria-hidden="true" />
        {t('skills.tooBigTitle', { name })}
      </h2>
      <div className="skills-add-body">
        <p>
          {t(single ? 'skills.tooBigSkillBody' : 'skills.tooBigBody', {
            name,
            size: sizeLabel(size),
            space
          })}
        </p>
      </div>
      <footer>
        <button type="button" className="btn btn-lg" onClick={close}>
          {t('common.cancel')}
        </button>
        {pickSingles && (
          <button type="button" className="btn btn-lg" onClick={pickSingles}>
            {t('skills.pickSingles')}
          </button>
        )}
        <button
          type="button"
          className="btn btn-lg btn-primary"
          disabled={!turnOnInSpace}
          onClick={turnOnInSpace ?? undefined}
        >
          {t('skills.turnOnInSpace', { space })}
        </button>
      </footer>
    </dialog>
  )
}
