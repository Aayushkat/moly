import { ArrowRight, Check, Minus, Plus, X } from 'lucide-react'
import { Fragment } from 'react'
import {
  addLevel,
  borderBounds,
  LEVELS_MAX,
  levelRanges,
  moveBorder,
  removeLevel,
  withRun,
  type Run,
  type WhoBuilds
} from '../../../shared/orchestrator/builders'
import {
  ASK_BEFORE,
  AUTOPILOT_LEVELS,
  type OrchestratorSettings,
  type OrchestratorSettingsChange,
  type OrchestratorState
} from '../../../shared/orchestrator/state'
import {
  agentInSpace,
  hasFreeAccount,
  remainingPct,
  startFrozen,
  type AccountUsage
} from '../../../shared/start-accounts'
import type { AppState, SkillFlow } from '../../../shared/types'
import {
  flowChoices,
  flowWarning,
  paceRunningLine,
  questionChoices,
  quietHoursChoices,
  quietKey,
  quietSpan,
  recheckAfterFixesChoices,
  runAllTestsChoices,
  shownCheck,
  tasksAtOnceChoices,
  toggledAskBefore
} from '../orchestrator-settings-view'
import { dayOf } from '../../../shared/day'
import { findFlow } from '../../../shared/skill-flows'
import { resolveMacLimit } from '../../../shared/task-limit'
import { heldBy, roomOnThisMac } from '../../../shared/orchestrator/queue'
import { limitsReached } from '../../../shared/orchestrator/spend'
import { useNow } from '../hooks'
import { snapshotOf } from '../limits'
import { openSettings, openSkillsPage, run, useMoly } from '../store'
import { t } from '../strings/t'
import { ChoiceMenu } from './ChoiceMenu'
import { FlowWarning } from './FlowWarning'
import { RunPickers } from './RunPickers'
import { ReviewerSkillWarning } from './ReviewerSkillWarning'
import { CostSection } from './CostSection'
import { Section } from './Section'
import { FullRunCommand } from './FullRunCommand'
import { OptionRow, SettingRow } from './SettingRows'
import { SelfUpdate } from './SelfUpdate'
import { SetupCommand } from './SetupCommand'
import { useSkillFlows } from './skills/hooks'
import { TakesWorkFrom } from './TakesWorkFrom'
import { TaskTests } from './TaskTests'
import { WhereWorkGoes } from './WhereWorkGoes'

type Change = (next: OrchestratorSettingsChange) => void

// Autopilot and checks: the orchestrator's settings behind the gear of its work panel.
export function AutopilotAndChecks({
  orchestrator,
  state
}: {
  orchestrator: OrchestratorState
  state: AppState
}): React.JSX.Element {
  const { projectId, settings } = orchestrator
  const project = state.projects.find(({ id }) => id === projectId)
  const space = state.spaces.find(({ id }) => id === project?.spaceId)
  const change: Change = (next) => run(window.moly.changeOrchestratorSettings(projectId, next))
  return (
    <>
      <WhereWorkGoes
        projectId={projectId}
        sendEachTask={settings.sendEachTask}
        onSendEachTask={(sendEachTask) => change({ sendEachTask })}
      />
      <Section title={t('orchestrator.autopilot.title')}>
        <div
          role="radiogroup"
          aria-label={t('orchestrator.autopilot.title')}
          className="grid w-full"
        >
          {AUTOPILOT_LEVELS.map((level) => (
            <OptionRow
              key={level}
              checked={settings.autopilot === level}
              name={t(`orchestrator.autopilot.${level}`)}
              line={t(
                level === 'ask-me'
                  ? 'orchestrator.autopilot.askMeLine'
                  : settings.planChecks === null
                    ? 'orchestrator.autopilot.fullLineUnchecked'
                    : 'orchestrator.autopilot.fullLine'
              )}
              onSelect={() => change({ autopilot: level })}
            />
          ))}
        </div>
        <SettingRow
          title={t('orchestrator.autopilot.merge')}
          line={
            settings.autopilot === 'full'
              ? t('orchestrator.autopilot.mergeLine')
              : `${t('orchestrator.autopilot.mergeLine')} ${t('orchestrator.autopilot.mergeFullOnly')}`
          }
          control={
            <button
              type="button"
              role="switch"
              className="toggle mt-0.5"
              aria-label={t('orchestrator.autopilot.merge')}
              aria-checked={settings.mergeOnItsOwn}
              disabled={settings.autopilot !== 'full'}
              onClick={() => change({ mergeOnItsOwn: !settings.mergeOnItsOwn })}
            />
          }
        />
      </Section>
      <TakesWorkFrom projectId={projectId} settings={settings} />
      <Checks projectId={projectId} settings={settings} change={change} />
      <SetupCommand projectId={projectId} settings={settings} change={change} />
      <TaskTests projectId={projectId} settings={settings} change={change} />
      <Section title={t('orchestrator.pace.title')}>
        <SettingRow
          title={t('orchestrator.pace.tasksAtOnce')}
          line={t('orchestrator.pace.tasksAtOnceLine')}
          control={
            <ChoiceMenu
              label={t('orchestrator.pace.tasksAtOnce')}
              choices={tasksAtOnceChoices(settings.tasksAtOnce)}
              value={settings.tasksAtOnce}
              onChoose={(tasksAtOnce) => change({ tasksAtOnce })}
            />
          }
        >
          <PaceStatus orchestrator={orchestrator} state={state} />
        </SettingRow>
        <WhoBuildsRule
          state={state}
          projectId={projectId}
          rule={settings.whoBuilds}
          onChange={(whoBuilds) => change({ whoBuilds })}
        />
        <SettingRow
          title={t('orchestrator.whoReviews.title')}
          line={t('orchestrator.whoReviews.lead')}
        >
          <div
            role="group"
            aria-label={t('orchestrator.whoReviews.title')}
            className="flex flex-wrap items-center gap-2 text-[13px]"
          >
            <RunPickers
              run={settings.whoReviews}
              row={t('orchestrator.whoReviews.title')}
              offer={state.agentOffers[settings.whoReviews.agent]}
              inSpace={(agent) => agentInSpace(state, projectId, agent)}
              noFreeAccount={false}
              onRun={(whoReviews) => change({ whoReviews })}
            />
          </div>
          {space && (
            <ReviewerSkillWarning
              projectId={projectId}
              space={space}
              agent={settings.whoReviews.agent}
              checks={settings}
            />
          )}
        </SettingRow>
        <SettingRow
          title={t('orchestrator.pace.questions')}
          line={t('orchestrator.pace.questionsLine')}
          control={
            <ChoiceMenu
              label={t('orchestrator.pace.questions')}
              choices={questionChoices(settings.decideQuestionsAfterMinutes)}
              value={settings.decideQuestionsAfterMinutes}
              onChoose={(decideQuestionsAfterMinutes) => change({ decideQuestionsAfterMinutes })}
            />
          }
        />
        <SettingRow
          title={t('orchestrator.pace.quietHours')}
          line={t('orchestrator.pace.quietHoursLine')}
          control={
            <ChoiceMenu
              label={t('orchestrator.pace.quietHours')}
              choices={quietHoursChoices(settings.quietHours)}
              value={quietKey(settings.quietHours)}
              onChoose={(key) => change({ quietHours: quietSpan(key) })}
            />
          }
        />
        <SettingRow
          title={t('orchestrator.pace.watchStalls')}
          line={t(`orchestrator.pace.watchStallsLine.${settings.watchStalls ? 'on' : 'off'}`)}
          control={
            <button
              type="button"
              role="switch"
              className="toggle mt-0.5"
              aria-label={t('orchestrator.pace.watchStalls')}
              aria-checked={settings.watchStalls}
              onClick={() => change({ watchStalls: !settings.watchStalls })}
            />
          }
        />
        <SettingRow
          title={t('orchestrator.pace.alwaysAsk')}
          line={t('orchestrator.pace.alwaysAskLine')}
        >
          <div
            role="group"
            aria-label={t('orchestrator.pace.alwaysAsk')}
            className="flex flex-wrap gap-1.5"
          >
            {ASK_BEFORE.map((reason) => {
              const on = settings.alwaysAskBefore.includes(reason)
              const Icon = on ? Check : Plus
              return (
                <button
                  key={reason}
                  type="button"
                  aria-pressed={on}
                  className={`inline-flex h-6 items-center gap-1 rounded-full border pr-2.5 pl-2 text-xs ${on ? 'border-transparent bg-sel text-fg' : 'border-line-strong text-muted hover:bg-fill'}`}
                  onClick={() =>
                    change({ alwaysAskBefore: toggledAskBefore(settings.alwaysAskBefore, reason) })
                  }
                >
                  <Icon
                    className={`lucide size-3 ${on ? 'text-accent-ink' : ''}`}
                    aria-hidden="true"
                  />
                  {t(`orchestrator.pace.reasons.${reason}`)}
                </button>
              )
            })}
          </div>
        </SettingRow>
      </Section>
      <SelfUpdate projectId={projectId} settings={settings} change={change} />
      <CostSection
        projectId={projectId}
        orchestrator={orchestrator}
        sessions={state.sessions}
        changeSettings={change}
      />
    </>
  )
}

function PaceStatus({
  orchestrator,
  state
}: {
  orchestrator: OrchestratorState
  state: AppState
}): React.JSX.Element | null {
  const orchestrators = useMoly((store) => store.orchestrators)
  const machineHold = useMoly((store) => store.machineHeld[orchestrator.projectId] ?? null)
  const autoCeiling = useMoly((store) => store.autoCeiling)
  const reached = limitsReached(orchestrator, state.sessions, dayOf(useNow()))
  // Until main sends what Auto allows, there is no number to count room against.
  if (
    autoCeiling === null &&
    (state.settings.tasksOnThisMac === 'auto' || orchestrator.settings.tasksAtOnce === 'auto')
  )
    return null
  const limit = resolveMacLimit(state.settings.tasksOnThisMac, autoCeiling ?? 1)
  const room = roomOnThisMac(limit, Object.values(orchestrators))
  const held = heldBy(orchestrator, room, machineHold, reached, autoCeiling ?? 1)
  return (
    <p role="status" className="text-xs leading-[18px] text-muted">
      {paceRunningLine(orchestrator.tasks.filter((task) => task.status === 'running').length, held)}
    </p>
  )
}

function Checks({
  projectId,
  settings,
  change
}: {
  projectId: string
  settings: OrchestratorSettings
  change: Change
}): React.JSX.Element {
  const loaded = useSkillFlows()
  const flows = loaded.value ?? []
  // Until the flows are read, a stored name is neither shown nor judged.
  const read = loaded.value !== null
  const planFlow = findFlow(flows, settings.planChecks, 'plan')
  const taskFlow = findFlow(flows, settings.taskChecks, 'code')
  return (
    <Section
      title={t('orchestrator.checks.title')}
      lead={t('orchestrator.checks.note')}
      action={
        <button
          type="button"
          className="btn btn-ghost"
          onClick={() => {
            openSettings('config')
            openSkillsPage('flows')
          }}
        >
          {t('orchestrator.checks.edit')}
        </button>
      }
    >
      <SettingRow
        title={t('orchestrator.checks.beforePlan')}
        line={t('orchestrator.checks.beforePlanLine')}
        control={
          <ChoiceMenu
            label={t('orchestrator.checks.beforePlan')}
            choices={flowChoices(flows, 'plan', t('orchestrator.checks.beforePlanNone'))}
            value={planFlow?.name ?? null}
            onChoose={(planChecks) => change({ planChecks })}
            disabled={!read}
          />
        }
      >
        <FlowChain flow={planFlow} after={[]} />
        <FlowWarning text={read ? flowWarning(flows, settings.planChecks, 'plan') : null} />
      </SettingRow>
      <SettingRow
        title={t('orchestrator.checks.afterTask')}
        line={t('orchestrator.checks.afterTaskLine')}
        control={
          <ChoiceMenu
            label={t('orchestrator.checks.afterTask')}
            choices={flowChoices(flows, 'code', t('orchestrator.checks.afterTaskNone'))}
            value={taskFlow?.name ?? null}
            onChoose={(taskChecks) => change({ taskChecks })}
            disabled={!read}
          />
        }
      >
        <FlowChain
          flow={taskFlow}
          after={[t('skillFlows.fixesStep'), t('orchestrator.task.tests')]}
        />
        <FlowWarning text={read ? flowWarning(flows, settings.taskChecks, 'code') : null} />
      </SettingRow>
      {shownCheck(loaded.value, settings.taskChecks, 'code') !== null && (
        <SettingRow
          title={t('orchestrator.checks.recheckAfterFixes')}
          line={t('orchestrator.checks.recheckAfterFixesLine')}
          control={
            <ChoiceMenu
              label={t('orchestrator.checks.recheckAfterFixes')}
              choices={recheckAfterFixesChoices()}
              value={settings.recheckAfterFixes}
              onChoose={(recheckAfterFixes) => change({ recheckAfterFixes })}
            />
          }
        />
      )}
      <SettingRow
        title={t('orchestrator.checks.runAllTests')}
        line={t('orchestrator.checks.runAllTestsLine')}
        control={
          <ChoiceMenu
            label={t('orchestrator.checks.runAllTests')}
            choices={runAllTestsChoices()}
            value={settings.runAllTests}
            onChoose={(runAllTests) => change({ runAllTests })}
          />
        }
      />
      <FullRunCommand projectId={projectId} settings={settings} change={change} />
      {loaded.error && (
        <p role="alert" className="text-xs text-st-error">
          {loaded.error}
        </p>
      )}
    </Section>
  )
}

// The skills a flow runs in order, then what always follows them.
function FlowChain({
  flow,
  after
}: {
  flow: SkillFlow | undefined
  after: string[]
}): React.JSX.Element | null {
  if (!flow) return null
  return (
    <p className="flex flex-wrap items-center gap-1 text-faint">
      {[...flow.skills, ...after].map((step, index) => (
        <Fragment key={`${index}-${step}`}>
          {index > 0 && <ArrowRight className="lucide size-3" aria-hidden="true" />}
          <span className="chip">{step}</span>
        </Fragment>
      ))}
    </p>
  )
}

function WhoBuildsRule({
  state,
  projectId,
  rule,
  onChange
}: {
  state: AppState
  projectId: string
  rule: WhoBuilds
  onChange: (rule: WhoBuilds) => void
}): React.JSX.Element {
  const limits = useMoly((store) => store.limits)
  const now = useNow().getTime()
  const usage: AccountUsage = {
    remaining: (id) => remainingPct(snapshotOf(limits, id), now),
    frozen: (id) => startFrozen(state, projectId, id, now)
  }
  const pickers = (
    levelRun: Run,
    row: string,
    warnNoFree: boolean,
    onRun: (run: Run) => void
  ): React.JSX.Element => (
    <RunPickers
      run={levelRun}
      row={row}
      offer={state.agentOffers[levelRun.agent]}
      inSpace={(agent) => agentInSpace(state, projectId, agent)}
      noFreeAccount={warnNoFree && !hasFreeAccount(state, projectId, levelRun.agent, usage)}
      onRun={onRun}
    />
  )
  const { levels } = rule
  return (
    <SettingRow title={t('orchestrator.whoBuilds.title')} line={t('orchestrator.whoBuilds.lead')}>
      <ul aria-label={t('orchestrator.whoBuilds.title')} className="grid gap-1.5">
        {levelRanges(levels).map(({ level, from, to }, index) => {
          const row = t('orchestrator.whoBuilds.level', { level: index + 1 })
          const last = index === levels.length - 1
          return (
            <li
              key={index}
              aria-label={row}
              className="flex flex-wrap items-center gap-2 text-[13px]"
            >
              {last ? (
                <span className="tabular-nums">
                  {t('orchestrator.whoBuilds.range', { from, to })}
                </span>
              ) : (
                <RangeEnd
                  label={row}
                  from={from}
                  value={to}
                  {...borderBounds(levels, index)}
                  onChange={(upTo) =>
                    onChange({ ...rule, levels: moveBorder(levels, index, upTo) })
                  }
                />
              )}
              {pickers(level, row, true, (run) =>
                onChange({ ...rule, levels: withRun(levels, index, run) })
              )}
              <button
                type="button"
                className="icon-btn sm"
                aria-label={t('orchestrator.whoBuilds.removeLevel', { row })}
                disabled={levels.length <= 1}
                onClick={() => onChange({ ...rule, levels: removeLevel(levels, index) })}
              >
                <X />
              </button>
            </li>
          )
        })}
      </ul>
      <button
        type="button"
        className="btn btn-ghost self-start"
        disabled={levels.length >= LEVELS_MAX}
        onClick={() => onChange({ ...rule, levels: addLevel(levels) })}
      >
        {t('orchestrator.whoBuilds.addLevel')}
      </button>
      <div
        role="group"
        aria-label={t('orchestrator.whoBuilds.plannerRow')}
        className="flex flex-wrap items-center gap-2 text-[13px]"
      >
        <span>{t('orchestrator.whoBuilds.plannerRow')}</span>
        {pickers(rule.planner, t('orchestrator.whoBuilds.plannerRow'), false, (planner) =>
          onChange({ ...rule, planner })
        )}
      </div>
    </SettingRow>
  )
}

// The top of a level's range, moved a step at a time between its neighbours.
function RangeEnd({
  label,
  from,
  value,
  min,
  max,
  onChange
}: {
  label: string
  from: number
  value: number
  min: number
  max: number
  onChange: (value: number) => void
}): React.JSX.Element {
  return (
    <span className="flex items-center gap-1 tabular-nums">
      {t('orchestrator.whoBuilds.from', { from })}
      <button
        type="button"
        className="icon-btn sm"
        aria-label={t('orchestrator.whoBuilds.lower', { label })}
        disabled={value <= min}
        onClick={() => onChange(value - 1)}
      >
        <Minus />
      </button>
      <output className="w-4 text-center">{value}</output>
      <button
        type="button"
        className="icon-btn sm"
        aria-label={t('orchestrator.whoBuilds.higher', { label })}
        disabled={value >= max}
        onClick={() => onChange(value + 1)}
      >
        <Plus />
      </button>
    </span>
  )
}
