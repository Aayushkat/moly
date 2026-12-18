import { useState } from 'react'
import type { OrchestratorSettingsChange } from '../../../../shared/orchestrator/state'
import { findFlow, flowsOfKind } from '../../../../shared/skill-flows'
import type {
  Project,
  SkillFlow,
  SkillFlowKind,
  SkillsScope,
  SkillsSnapshot
} from '../../../../shared/types'
import { errorMessage } from '../../format'
import type { Choice } from '../../choice'
import type { Readiness } from '../../readiness'
import { flowChoices, flowWarning } from '../../orchestrator-settings-view'
import {
  newSessionPreset,
  newSessionTargetIds,
  presetReadiness,
  readinessLabel,
  spaceFolders,
  type SpaceFolders
} from '../../preset-readiness'
import { useMoly } from '../../store'
import { t } from '../../strings/t'
import { ChoiceMenu } from '../ChoiceMenu'
import { ConfirmDialog } from '../ConfirmDialog'
import { ErrorBanner } from '../ErrorBanner'
import { FlowWarning } from '../FlowWarning'
import { useAction, type Action } from './hooks'
import { PlaceGlyph } from './PlaceGlyph'
import { ReadinessGlyph } from './ReadinessGlyph'
import { presetResult, scopeKey } from './view-model'

type Place = (skills: string[], targetIds: string[]) => Promise<unknown>
// place throws, for a confirmation that shows its own error; turnOn reports in the block's banner.
interface Turn {
  place: (skills: string[], targetIds: string[]) => Promise<void>
  turnOn: Place
}
type SpaceScope = SkillsScope & { scope: { kind: 'space'; spaceId: string } }
const isSpace = (scope: SkillsScope): scope is SpaceScope => scope.scope.kind === 'space'

export function PresetPlaces({
  data,
  refresh
}: {
  data: SkillsSnapshot
  refresh: () => Promise<void>
}): React.JSX.Element {
  const action = useAction()
  const [notice, setNotice] = useState<string | null>(null)
  const place: Turn['place'] = async (skills, targetIds) => {
    setNotice(null)
    try {
      setNotice(presetResult(await window.moly.placeSkills(skills, targetIds)))
    } catch (failure) {
      throw new Error(t('skillFlows.places.turnOnFailed', { detail: errorMessage(failure) }), {
        cause: failure
      })
    } finally {
      await refresh()
    }
  }
  const turn: Turn = {
    place,
    turnOn: (skills, targetIds) =>
      action.run(() => place(skills, targetIds), 'skillFlows.changeFailed')
  }
  return (
    <section aria-labelledby="preset-places" className="mt-6">
      <h3 id="preset-places" className="preset-section-title">
        {t('skillFlows.places.title')}
      </h3>
      {action.error && <ErrorBanner message={action.error} />}
      {notice && (
        <p role="status" className="text-xs whitespace-pre-line text-muted">
          {notice}
        </p>
      )}
      <SessionPlaces
        data={data}
        action={action}
        setNotice={setNotice}
        refresh={refresh}
        turn={turn}
      />
      <OrchestratorPlaces data={data} action={action} turn={turn} />
    </section>
  )
}

function SessionPlaces({
  data,
  action,
  setNotice,
  refresh,
  turn
}: {
  data: SkillsSnapshot
  action: Action
  setNotice: (notice: string | null) => void
  refresh: () => Promise<void>
  turn: Turn
}): React.JSX.Element {
  const storedId = useMoly((store) => store.state?.settings.newSessionSkillFlowId ?? null)
  const { flow, warning } = newSessionPreset(data.skillFlows, storedId)
  const choices: Choice<string | null>[] = [
    { value: null, label: t('skillFlows.none'), line: null },
    ...flowsOfKind(data.skillFlows, 'code').map(({ id, name, skills }) => ({
      value: id,
      label: name,
      line: skills.join(' → ')
    }))
  ]
  function choose(id: string | null): Promise<unknown> {
    const chosen = data.skillFlows.find((entry) => entry.id === id)
    return action.run(async () => {
      setNotice(null)
      await window.moly.updateSettings({ newSessionSkillFlowId: id })
      if (!chosen) return
      try {
        setNotice(
          presetResult(await window.moly.placeSkills(chosen.skills, newSessionTargetIds(data)))
        )
      } catch (failure) {
        throw new Error(t('skillFlows.applyFailed', { detail: errorMessage(failure) }), {
          cause: failure
        })
      } finally {
        await refresh()
      }
    }, 'skillFlows.changeFailed')
  }
  const spaces = data.scopes.filter(isSpace)
  return (
    <div className="mb-6">
      <h4 className="text-sm font-semibold">{t('skillFlows.places.sessions')}</h4>
      <p className="text-xs text-muted">{t('skillFlows.places.sessionsLine')}</p>
      <table className="skills-table preset-places">
        <tbody>
          <tr>
            <td />
            <td>
              <b>{t('skillFlows.places.allNew')}</b>
              <p className="truncate">{t('skillFlows.places.allNewLine')}</p>
              <FlowWarning text={warning} />
            </td>
            <td className="text-right">
              <ChoiceMenu
                label={t('skillFlows.places.allNew')}
                choices={choices}
                value={flow?.id ?? null}
                onChoose={(id) => void choose(id)}
                disabled={action.busy}
              />
            </td>
          </tr>
          {spaces.map((scope) => (
            <SpaceLine
              key={scopeKey(scope.scope)}
              scope={scope}
              flow={flow}
              data={data}
              busy={action.busy}
              turn={turn}
            />
          ))}
        </tbody>
      </table>
    </div>
  )
}

function SpaceLine({
  scope,
  flow,
  data,
  busy,
  turn
}: {
  scope: SpaceScope
  flow: SkillFlow | undefined
  data: SkillsSnapshot
  busy: boolean
  turn: Turn
}): React.JSX.Element {
  const place = spaceFolders(data, scope.scope.spaceId)
  return (
    <tr>
      <td>
        <PlaceGlyph scope={scope} />
      </td>
      <td>
        <b>{scope.label}</b>
        {place.followsAll && (
          <span className="preset-tag ml-2" title={t('skillFlows.places.followsAllLabel')}>
            {t('skillFlows.places.followsAll')}
          </span>
        )}
      </td>
      <td className="text-right">
        <ReadinessStatus
          readiness={presetReadiness(flow, data.skills, place.folders)}
          place={place}
          name={scope.label}
          busy={busy}
          turn={turn}
        />
      </td>
    </tr>
  )
}

function OrchestratorPlaces({
  data,
  action,
  turn
}: {
  data: SkillsSnapshot
  action: Action
  turn: Turn
}): React.JSX.Element {
  const loaded = useMoly((store) => store.orchestratorsLoaded)
  const orchestrators = useMoly((store) => store.orchestrators)
  const projects = useMoly((store) => store.state?.projects)
  const rows = (projects ?? []).flatMap((project) => {
    const orchestrator = orchestrators[project.id]
    return orchestrator ? [{ project, settings: orchestrator.settings }] : []
  })
  function change(projectId: string, next: OrchestratorSettingsChange): void {
    void action.run(
      () => window.moly.changeOrchestratorSettings(projectId, next),
      'skillFlows.changeFailed'
    )
  }
  return (
    <div>
      <h4 className="text-sm font-semibold">{t('skillFlows.places.orchestrator')}</h4>
      <p className="text-xs text-muted">{t('skillFlows.places.orchestratorLine')}</p>
      {rows.length === 0 ? (
        <p className="skills-empty">
          {t(loaded ? 'skillFlows.places.noOrchestrators' : 'skillFlows.places.loading')}
        </p>
      ) : (
        <table className="skills-table preset-places">
          <tbody>
            {rows.map(({ project, settings }) => (
              <CheckLines
                key={project.id}
                project={project}
                data={data}
                planChecks={settings.planChecks}
                taskChecks={settings.taskChecks}
                busy={action.busy}
                turn={turn}
                change={(next) => change(project.id, next)}
              />
            ))}
          </tbody>
        </table>
      )}
    </div>
  )
}

function CheckLines({
  project,
  data,
  planChecks,
  taskChecks,
  busy,
  turn,
  change
}: {
  project: Project
  data: SkillsSnapshot
  planChecks: string | null
  taskChecks: string | null
  busy: boolean
  turn: Turn
  change: (next: OrchestratorSettingsChange) => void
}): React.JSX.Element {
  const place = spaceFolders(data, project.spaceId)
  const line = (
    kind: SkillFlowKind,
    title: string,
    stored: string | null,
    noneLine: string,
    choose: (name: string | null) => void
  ): React.JSX.Element => {
    const flow = findFlow(data.skillFlows, stored, kind)
    const warning = flowWarning(data.skillFlows, stored, kind)
    return (
      <tr key={kind}>
        <td />
        <td>
          <b>{title}</b>
          <p className="truncate">{project.name}</p>
          <FlowWarning text={warning} />
        </td>
        <td className="text-right">
          <span className="inline-flex items-center gap-2">
            <ReadinessStatus
              readiness={presetReadiness(flow, data.skills, place.folders)}
              place={place}
              name={project.name}
              busy={busy}
              turn={turn}
            />
            <ChoiceMenu
              label={`${title} · ${project.name}`}
              choices={flowChoices(data.skillFlows, kind, noneLine)}
              value={flow?.name ?? null}
              onChoose={choose}
              disabled={busy}
            />
          </span>
        </td>
      </tr>
    )
  }
  return (
    <>
      {line(
        'plan',
        t('skillFlows.places.orchestratorPlan'),
        planChecks,
        t('orchestrator.checks.beforePlanNone'),
        (name) => change({ planChecks: name })
      )}
      {line(
        'code',
        t('skillFlows.places.orchestratorTask'),
        taskChecks,
        t('orchestrator.checks.afterTaskNone'),
        (name) => change({ taskChecks: name })
      )}
    </>
  )
}

// Turning a skill on for a place that follows All spaces changes every space sharing it, so it asks.
function ReadinessStatus({
  readiness,
  place,
  name,
  busy,
  turn
}: {
  readiness: Readiness
  place: SpaceFolders
  name: string
  busy: boolean
  turn: Turn
}): React.JSX.Element {
  const [asking, setAsking] = useState<string[] | null>(null)
  const targetIds = place.folders.map((folder) => folder.id)
  return (
    <span className="inline-flex items-center gap-1.5 text-xs">
      <ReadinessGlyph readiness={readiness} />
      <span>{readinessLabel(readiness)}</span>
      {readiness.kind === 'off' && (
        <button
          type="button"
          className="btn"
          disabled={busy}
          aria-label={t('skillFlows.places.turnOnIn', { place: name })}
          onClick={() =>
            place.followsAll
              ? setAsking(readiness.skills)
              : void turn.turnOn(readiness.skills, targetIds)
          }
        >
          {t('skillFlows.places.turnOn')}
        </button>
      )}
      {asking && (
        <ConfirmDialog
          title={t('skillFlows.places.confirmTitle')}
          confirmLabel={t('skillFlows.places.turnOn')}
          busyLabel={t('skillFlows.places.turningOn')}
          onConfirm={() => turn.place(asking, targetIds)}
          onClose={() => setAsking(null)}
        >
          <p>
            {t('skillFlows.places.confirmBody', {
              space: name,
              skills: asking.join(', ')
            })}
          </p>
        </ConfirmDialog>
      )}
    </span>
  )
}
