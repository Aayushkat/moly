import { Trash2, TriangleAlert } from 'lucide-react'
import type { DeletedPack, SkillUsage } from '../../../../shared/types'
import { sizeLabel } from '../../format'
import { currentPlatform } from '../../platform'
import { plural, t } from '../../strings/t'
import { ErrorBanner } from '../ErrorBanner'
import { useAction, useLoaded, useModal } from './hooks'
import { deletionRows, packRef, type DeletablePack } from './pack-delete'
import { usedSkills } from './places'

// One confirmation, no typed name: everything goes to the Trash and can be put back.
export function DeletePackDialog({
  pack,
  usage,
  close,
  deleted
}: {
  pack: DeletablePack
  usage: SkillUsage | null
  close: () => void
  deleted: (result: DeletedPack) => void
}): React.JSX.Element {
  const { busy, error, run } = useAction()
  const modal = useModal(close, busy)
  const plan = useLoaded(
    () => window.moly.planPackDeletion(packRef(pack)),
    [pack.id],
    'skills.deletePlanFailed'
  )
  const used = usedSkills(pack, usage)
  const failed = plan.error ?? error
  return (
    <dialog {...modal} className="skills-decision skills-add" aria-labelledby="delete-pack-title">
      <h2 id="delete-pack-title">
        <Trash2 aria-hidden="true" />
        {t('skills.deleteTitle', { pack: pack.name })}
      </h2>
      <div className="skills-add-body">
        <p className="skills-delete-how">
          {t(`skills.deleteHow.${pack.kind}`, { pack: pack.name })}{' '}
          {plural('skills.deleteEffect', pack.skills.length)}
        </p>
        {plan.value ? (
          <div className="skills-delete-rows">
            {deletionRows(plan.value, currentPlatform()).map((row) => (
              <div key={row.label} className={row.repository ? 'is-repository' : undefined}>
                <span className="mono">{row.label}</span>
                <span className="num">{row.detail}</span>
              </div>
            ))}
          </div>
        ) : (
          !plan.error && <p role="status">{t('skills.deleteChecking')}</p>
        )}
        {used.length > 0 && (
          <p className="skills-note skills-delete-used">
            <TriangleAlert aria-hidden="true" />
            {plural('skills.deleteUsed', used.length, { names: used.slice(0, 3).join(', ') })}
          </p>
        )}
        {failed && <ErrorBanner message={failed} />}
      </div>
      <footer>
        <button type="button" className="btn btn-lg" disabled={busy} onClick={close}>
          {t('common.cancel')}
        </button>
        <button
          type="button"
          className="btn btn-lg skill-remove-confirm"
          disabled={busy || !plan.value}
          onClick={() =>
            void run(async () => {
              deleted(await window.moly.deletePack(packRef(pack)))
            }, 'skills.deleteFailed')
          }
        >
          {t('skills.deleteDo', { size: sizeLabel(plan.value?.size ?? pack.size) })}
        </button>
      </footer>
    </dialog>
  )
}
