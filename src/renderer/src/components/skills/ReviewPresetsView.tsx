import { Plus } from 'lucide-react'
import { flowsOfKind } from '../../../../shared/skill-flows'
import { SKILL_FLOW_KINDS, type SkillFlowKind, type SkillsSnapshot } from '../../../../shared/types'
import { newPresetName, presetGroupId, presetPlaces } from '../../review-presets'
import { useMoly } from '../../store'
import { t } from '../../strings/t'
import { ErrorBanner } from '../ErrorBanner'
import { useAction, useSkillsSection } from './hooks'
import { PresetPlaces } from './PresetPlaces'
import { ReviewPresetCard } from './ReviewPresetCard'
import { SkillFlowTotals } from './SkillFlowTotals'

export function ReviewPresetsView({
  data,
  refresh
}: {
  data: SkillsSnapshot
  refresh: () => Promise<void>
}): React.JSX.Element {
  useSkillsSection()
  const steps = [...new Set(data.skillFlows.flatMap((flow) => flow.skills))]
  return (
    <>
      <header className="skills-head skills-library-head">
        <div>
          <h2>{t('skillFlows.title')}</h2>
          <p>{t('skillFlows.intro')}</p>
        </div>
      </header>
      {SKILL_FLOW_KINDS.map((kind) => (
        <PresetGroup key={kind} kind={kind} data={data} refresh={refresh} />
      ))}
      <PresetPlaces data={data} refresh={refresh} />
      <SkillFlowTotals skills={steps} />
    </>
  )
}

function PresetGroup({
  kind,
  data,
  refresh
}: {
  kind: SkillFlowKind
  data: SkillsSnapshot
  refresh: () => Promise<void>
}): React.JSX.Element {
  const settings = useMoly((store) => store.state?.settings)
  const projects = useMoly((store) => store.state?.projects)
  const orchestrators = useMoly((store) => store.orchestrators)
  const { busy, error, run } = useAction()
  const flows = flowsOfKind(data.skillFlows, kind)
  const create = (): Promise<unknown> =>
    run(async () => {
      await window.moly.saveSkillFlow({
        id: crypto.randomUUID(),
        name: newPresetName(data.skillFlows, kind),
        skills: [],
        kind
      })
      await refresh()
    }, 'skillFlows.failed')
  return (
    <section id={presetGroupId(kind)} aria-labelledby={`${presetGroupId(kind)}-title`}>
      <div className="preset-group-head">
        <h3 id={`${presetGroupId(kind)}-title`}>{t(`skillFlows.groups.${kind}.title`)}</h3>
        <span className="preset-tag">{t(`skillFlows.groups.${kind}.tag`)}</span>
      </div>
      <p className="mb-2 text-xs text-muted">{t(`skillFlows.groups.${kind}.line`)}</p>
      {error && <ErrorBanner message={error} />}
      {kind === 'plan' && flows.length === 0 && (
        <p className="skills-empty mb-3">{t('skillFlows.groups.plan.empty')}</p>
      )}
      <div className="preset-cards">
        {flows.map((flow) => (
          <ReviewPresetCard
            key={flow.id}
            flow={flow}
            skills={data.skills}
            places={settings ? presetPlaces(flow, settings, orchestrators, projects ?? []) : []}
            refresh={refresh}
          />
        ))}
        <button
          type="button"
          className="preset-card preset-card-new"
          disabled={busy}
          onClick={() => void create()}
        >
          <Plus aria-hidden="true" />
          {t(`skillFlows.groups.${kind}.new`)}
        </button>
      </div>
    </section>
  )
}
