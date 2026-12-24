import { COMPACT_LABELS } from '../compact-labels'
import { isLiveSession } from '../../../shared/sessions'
import { ChevronDown, FileText, Globe, KeyRound, ListChecks, RefreshCw, Rocket } from 'lucide-react'
import { useState } from 'react'
import { SessionAccount } from './SessionAccount'
import { PausedStatus } from './PausedStatus'
import { COMPACT_MODES, type CompactMode, type Project, type Session } from '../../../shared/types'
import { CONTEXT_WARN_FROM, contextOf } from '../board-model'
import { agentName } from '../format'
import { usePopover } from '../hooks'
import { hasSkillFlow } from '../skill-flow-item'
import {
  OPEN_PANEL,
  run,
  runUserTurn,
  showSkillFlowPanel,
  toggleOrchestratorPanel,
  useMoly
} from '../store'
import { t } from '../strings/t'
import { ContextBar } from './ContextBar'
import { ORCHESTRATOR_PANEL_ID } from './OrchestratorPanel'

interface SessionHeaderProps {
  session: Session
  project: Project | null
  orchestratorProjectId?: string
}

export function SessionHeader({
  session,
  project,
  orchestratorProjectId
}: SessionHeaderProps): React.JSX.Element {
  const previewOpen = useMoly((store) => store.previews[session.id]?.open ?? false)
  const skillFlowShown = useMoly((store) => store.skillFlowPanels[session.id] === true)
  // The orchestrator's page has no Skill flow panel; its Tasks panel takes that place.
  const flowOffered = orchestratorProjectId === undefined && hasSkillFlow(session)
  const flowShown = skillFlowShown && flowOffered
  const tasksOpen = useMoly(
    (store) =>
      orchestratorProjectId !== undefined &&
      (store.orchestratorPanels[orchestratorProjectId] ?? OPEN_PANEL).open
  )
  const tasksLabel = t(tasksOpen ? 'orchestrator.summary.hide' : 'orchestrator.summary.show')
  const context = contextOf(session)
  const { open: menuOpen, setOpen: setMenuOpen, ref: menuRef } = usePopover<HTMLDivElement>()
  const [compacting, setCompacting] = useState(false)
  const compact = (mode: CompactMode = 'smart'): void => {
    setMenuOpen(false)
    setCompacting(true)
    runUserTurn(
      window.moly.compact(session.id, { mode }).finally(() => setCompacting(false)),
      session.id
    )
  }
  const full = context !== null && context >= CONTEXT_WARN_FROM
  const space = useMoly((store) => store.state?.spaces.find(({ id }) => id === project?.spaceId))
  const identity = useMoly((store) => store.identities[session.id])

  return (
    <div className="contents text-xs whitespace-nowrap text-muted [&>:first-child]:ml-auto">
      {session.pausedUntil && (
        <span className="give-way-3 min-w-0 truncate">
          <PausedStatus until={session.pausedUntil} />
        </span>
      )}
      {session.signInWait && (
        <span role="status" className="give-way-3 flex min-w-0 items-center gap-1">
          <KeyRound className="lucide size-3.5 flex-none" aria-hidden />
          <span className="truncate">{t('header.signInWait')}</span>
        </span>
      )}
      <SessionAccount session={session} identity={identity} space={space} />
      <span className="flex min-w-0 items-center gap-2">
        {identity?.stale && isLiveSession(session) && (
          <button
            type="button"
            className="btn mr-2"
            title={t('header.restartTitle')}
            disabled={session.status === 'running'}
            onClick={() => run(window.moly.restartSession(session.id), session.id)}
          >
            {t('header.restart')}
          </button>
        )}
        <span className="whole-or-hidden">{t('header.context')}</span>
        {context === null ? (
          <span className="num" title={t('header.context')}>
            {t('header.noContext')}
          </span>
        ) : (
          <ContextBar fraction={context} barWidth="w-14" className="text-fg" />
        )}
        <button
          type="button"
          className="icon-btn"
          aria-label={t('preview.title')}
          title={t('preview.title')}
          aria-pressed={previewOpen && !flowShown}
          onClick={() => {
            if (flowShown) {
              showSkillFlowPanel(session.id, false)
              if (!previewOpen) run(window.moly.openPreview(session.id), session.id)
              return
            }
            run(
              previewOpen
                ? window.moly.closePreview(session.id)
                : window.moly.openPreview(session.id),
              session.id
            )
          }}
        >
          <Globe />
        </button>
        {orchestratorProjectId !== undefined && (
          <button
            type="button"
            className="icon-btn"
            aria-label={tasksLabel}
            title={tasksLabel}
            aria-expanded={tasksOpen}
            aria-controls={tasksOpen ? ORCHESTRATOR_PANEL_ID : undefined}
            onClick={() => toggleOrchestratorPanel(orchestratorProjectId)}
          >
            <Rocket />
          </button>
        )}
        {flowOffered && (
          <button
            type="button"
            className="icon-btn"
            aria-label={t('work.panel.tab')}
            title={t('work.panel.tab')}
            aria-pressed={flowShown}
            onClick={() => showSkillFlowPanel(session.id, !flowShown)}
          >
            <ListChecks />
          </button>
        )}
        {context !== null && isLiveSession(session) && (
          <div ref={menuRef} className="split relative">
            <button
              type="button"
              className={`btn h-[26px] ${full ? 'btn-primary' : ''}`}
              disabled={compacting}
              onClick={() => compact()}
            >
              {t(compacting ? 'compact.compacting' : 'header.compact')}
            </button>
            <button
              type="button"
              className={`btn h-[26px] ${full ? 'btn-primary' : ''}`}
              disabled={compacting}
              aria-haspopup="menu"
              aria-label={t('compact.more')}
              aria-expanded={menuOpen}
              onClick={() => setMenuOpen(!menuOpen)}
            >
              <ChevronDown className="lucide size-3.5" />
            </button>
            {menuOpen && (
              <div
                role="menu"
                data-preview-overlay
                className="pop top-full right-0 mt-1 w-[320px] text-[13px] leading-[18px] text-fg whitespace-normal"
              >
                <p className="px-2 pt-1 pb-0.5 text-[11px] font-semibold text-muted">
                  {t('compact.menuLabel', { agent: agentName(session.agent) })}{' '}
                  <span className="num">
                    {t('header.percent', { percent: Math.round(context * 100) })}
                  </span>
                </p>
                {COMPACT_MODES.map((mode) => {
                  const Icon = mode === 'native' ? RefreshCw : FileText
                  return (
                    <button
                      key={mode}
                      type="button"
                      role="menuitem"
                      className="menu-item items-start"
                      onClick={() => compact(mode)}
                    >
                      <Icon className="lucide mt-0.5 size-3.5" />
                      <span className="min-w-0 flex-1">
                        <b className="block font-medium">{t(COMPACT_LABELS[mode])}</b>
                        <small className="block text-[11px] leading-[15px] text-muted">
                          {t(`compact.${mode}Hint`, { agent: agentName(session.agent) })}
                        </small>
                      </span>
                      {mode === 'smart' && (
                        <span className="text-[11px] text-muted">{t('compact.recommended')}</span>
                      )}
                    </button>
                  )
                })}
              </div>
            )}
          </div>
        )}
      </span>
    </div>
  )
}
