import { useState } from 'react'
import { Trash2, X } from 'lucide-react'
import {
  CONFIG_VENDORS,
  type LibrarySkill,
  type SkillUsage,
  type SkillsSnapshot
} from '../../../../shared/types'
import { t } from '../../strings/t'
import { ErrorBanner } from '../ErrorBanner'
import { AgentLogo } from '../AgentLogo'
import { ActivityView } from './ActivityView'
import { ContentView } from './ContentView'
import { FilesView } from './FilesView'
import { LibraryActionDialog } from './LibraryActionDialog'
import { PlacementDecision } from './PlacementDecision'
import { SkillUse } from './SkillUse'
import { libraryUse } from './library-usage'
import { usePlacement } from './use-placement'
import { tokensLabel } from '../../format'
import { placeable, placementAction, scopeKey, skillPlaces, togglePlan } from './view-model'
import { useModal } from './hooks'

const TABS = ['overview', 'content', 'files', 'perAgent', 'activity'] as const

export function SkillDetail({
  skill,
  data,
  usage,
  close,
  refresh
}: {
  skill: LibrarySkill
  data: SkillsSnapshot
  usage: SkillUsage | null
  close: () => void
  refresh: () => Promise<void>
}): React.JSX.Element {
  const { name } = skill
  const [tab, setTab] = useState<(typeof TABS)[number]>('overview')
  const [removing, setRemoving] = useState(false)
  const [revision, setRevision] = useState(0)
  const placement = usePlacement(() => {
    setRevision((value) => value + 1)
    return refresh()
  })
  const { busy, error, notice, decision, change, toggle, run } = placement
  const modal = useModal(close, busy)
  const places = skillPlaces(data.scopes, name)
  return (
    <dialog
      {...modal}
      className="skill-detail"
      aria-labelledby="skill-detail-title"
      onClick={(event) => {
        if (event.target === modal.ref.current && !busy) close()
      }}
    >
      <div className="skill-detail-shell">
        <header>
          <h2 id="skill-detail-title">{name}</h2>
          <button
            type="button"
            className="icon-btn"
            aria-label={t('skills.closeDetails')}
            disabled={busy}
            onClick={close}
          >
            <X />
          </button>
        </header>
        <div className="skill-detail-body">
          <div className="seg" aria-label={t('skills.details')}>
            {TABS.map((value) => (
              <button
                type="button"
                key={value}
                aria-pressed={tab === value}
                onClick={() => setTab(value)}
              >
                {t(`skills.${value}`)}
              </button>
            ))}
          </div>
          {error && !decision && <ErrorBanner message={error} />}
          {notice && <p role="status">{notice}</p>}
          {tab === 'overview' && (
            <>
              <p className="skill-detail-description">{skill.description}</p>
              <dl className="skill-detail-meta">
                <dt>{t('skills.use')}</dt>
                <dd>
                  <SkillUse use={libraryUse(skill, data.scopes, usage)} now={new Date()} />
                </dd>
                <dt>{t('skills.whereOn')}</dt>
                <dd>
                  {places.length ? (
                    <ul className="skill-detail-places">
                      {places.map((scope) => (
                        <li key={scopeKey(scope.scope)}>
                          <span className="truncate" title={scope.label}>
                            {scope.label}
                          </span>
                          <button
                            type="button"
                            className="btn"
                            disabled={busy}
                            aria-label={t('skills.turnOffIn', { name, place: scope.label })}
                            onClick={() =>
                              void toggle(name, togglePlan(scope.targets, name), scope.label, false)
                            }
                          >
                            {t('skills.turnOff')}
                          </button>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    t('skills.notInUse')
                  )}
                </dd>
                {skill.sessionTokens !== undefined && (
                  <>
                    <dt>{t('skills.sessionCost')}</dt>
                    <dd className="num">
                      {t('skills.costTokens', { count: tokensLabel(skill.sessionTokens) })}
                    </dd>
                  </>
                )}
              </dl>
              <button
                type="button"
                className="btn"
                disabled={busy}
                onClick={() => setRemoving(true)}
              >
                <Trash2 aria-hidden="true" />
                {t('skills.removeFromLibrary')}
              </button>
            </>
          )}
          {tab === 'content' && <ContentView key={revision} skill={skill} />}
          {tab === 'activity' && <ActivityView key={revision} name={name} />}
          {tab === 'files' && (
            <FilesView
              key={revision}
              name={name}
              busy={busy}
              openEditor={() =>
                void run(() => window.moly.openSkillInEditor(name), 'skills.editorFailed')
              }
            />
          )}
          {tab === 'perAgent' && (
            <>
              <div className="skills-table-scroll">
                <table className="skills-table skill-matrix">
                  <thead>
                    <tr>
                      <th>{t('skills.where')}</th>
                      {CONFIG_VENDORS.map((vendor) => (
                        <th key={vendor}>
                          <span className="skill-vendor">
                            <AgentLogo agent={vendor} />
                            {t(`vendor.${vendor}`)}
                          </span>
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {data.scopes.filter(placeable).map((scope) => (
                      <tr key={scopeKey(scope.scope)}>
                        <th scope="row">{scope.label}</th>
                        {CONFIG_VENDORS.map((vendor) => {
                          const target = scope.targets.find((target) => target.vendor === vendor)
                          const state = target?.states[name] ?? 'absent'
                          const action = placementAction(state)
                          return (
                            <td key={vendor}>
                              {target ? (
                                <>
                                  <span className={`skill-state ${state}`}>
                                    {state !== 'absent' &&
                                      t(state === 'current' ? 'skills.on' : `skills.${state}`)}
                                  </span>
                                  <button
                                    type="button"
                                    className="btn"
                                    disabled={busy}
                                    aria-label={t('skills.actionLabel', {
                                      action: t(`skills.${action}`),
                                      scope: scope.label,
                                      vendor: t(`vendor.${vendor}`)
                                    })}
                                    onClick={() => void change(name, target, scope.label)}
                                  >
                                    {state === 'current' ? (
                                      <X aria-hidden="true" />
                                    ) : (
                                      t(`skills.${action}`)
                                    )}
                                  </button>
                                </>
                              ) : (
                                t('skills.unavailable')
                              )}
                            </td>
                          )
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="skill-library-path">
                {t('skills.perAgentNote')} {t('skills.petBase')}
              </p>
            </>
          )}
        </div>
      </div>
      <PlacementDecision placement={placement} />
      {removing && (
        <LibraryActionDialog
          action="remove"
          data={data}
          names={[name]}
          refresh={refresh}
          close={() => setRemoving(false)}
          completed={(_, removed) => {
            if (removed) close()
          }}
        />
      )}
    </dialog>
  )
}
