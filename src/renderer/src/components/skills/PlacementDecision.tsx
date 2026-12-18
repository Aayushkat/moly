import { t } from '../../strings/t'
import { EditedDialog } from './EditedDialog'
import { ErrorBanner } from '../ErrorBanner'
import { useModal } from './hooks'
import type { Decision, Placement } from './use-placement'

export function PlacementDecision({
  placement
}: {
  placement: Placement
}): React.JSX.Element | null {
  return (
    placement.decision && <DecisionDialog decision={placement.decision} placement={placement} />
  )
}

function DecisionDialog({
  decision: { name, files = [], removeOnly = false, scope, state, target },
  placement: { busy, error, save, setDecision, replaceDecision }
}: {
  decision: Decision
  placement: Placement
}): React.JSX.Element {
  const foreign = state === 'foreign'
  const vendor = t(`vendor.${target.vendor}`)
  const keep = (): void => setDecision(null)
  const modal = useModal(keep, busy)
  return (
    <dialog
      {...modal}
      className="skills-decision"
      aria-labelledby="edited-skill-title"
      aria-describedby="edited-skill-body"
    >
      <h2 id="edited-skill-title">
        {foreign
          ? t('skills.foreignTitle', { name, scope, vendor })
          : t('skills.editedTitle', { name, scope, vendor })}
      </h2>
      <p id="edited-skill-body">
        {!foreign && removeOnly ? (
          <>
            {t('skills.orphanEditedBody')}
            <span className="num">{t('skills.trashFolder')}</span>
            {t('skills.orphanEditedBodyEnd')}
          </>
        ) : (
          t(foreign ? 'skills.foreignBody' : 'skills.editedBody')
        )}
      </p>
      {!foreign && !removeOnly && <EditedDialog files={files} scope={scope} />}
      {error && <ErrorBanner message={error} />}
      <footer>
        <button type="button" className="btn btn-lg" disabled={busy} onClick={keep}>
          {t(foreign ? 'skills.cancel' : 'skills.keepEdit')}
        </button>
        {!foreign && !removeOnly && (
          <button type="button" className="btn btn-lg" disabled={busy} onClick={() => void save()}>
            {t('skills.saveLibrary')}
          </button>
        )}
        <button
          type="button"
          className="btn btn-lg btn-primary"
          disabled={busy}
          onClick={() => void replaceDecision()}
        >
          {t(removeOnly ? 'skills.moveToTrash' : 'skills.replace')}
        </button>
      </footer>
    </dialog>
  )
}
