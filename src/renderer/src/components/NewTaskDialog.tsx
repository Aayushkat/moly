import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { GitBranch } from 'lucide-react'
import {
  AGENT_KINDS,
  type AgentKind,
  type Ticket,
  type AppState,
  type ExistingTaskSource
} from '../../../shared/types'
import { bestAccount, startAccounts, startFrozen } from '../../../shared/start-accounts'
import { StartAccount } from './StartAccount'
import { accountTooltip, snapshotOf } from '../limits'
import { useNow } from '../hooks'
import { newSessionFlowId } from '../../../shared/skill-flows'
import { newTaskProjectId, projectLabel, projectName } from '../board-model'
import { agentName, errorMessage, shortRef } from '../format'
import { closeNewTask, submitNewTask, useMoly, type NewTaskRequest } from '../store'
import { t } from '../strings/t'
import { useLoaded } from './skills/hooks'
import { TicketPicker } from './TicketPicker'
import { VendorPlate } from './VendorPlate'

export function NewTaskDialog(props: { state: AppState } & NewTaskRequest): React.JSX.Element {
  const now = useNow().getTime()
  const titleId = useId()
  const [title, setTitle] = useState('')
  const titleEdited = useRef(false)
  const [chosenAgent, setAgent] = useState<AgentKind>('claude')
  const selectedSpaceId = useMoly((store) => store.selectedSpaceId)
  const [projectId, setProjectId] = useState(
    () => props.projectId ?? newTaskProjectId(props.state, props.spaceId ?? selectedSpaceId)
  )
  const choices =
    props.spaceId === undefined
      ? props.state.projects
      : props.state.projects.filter((project) => project.spaceId === props.spaceId)
  const limits = useMoly((store) => store.limits)
  const agent =
    [chosenAgent, ...AGENT_KINDS].find(
      (kind) => startAccounts(props.state, projectId, kind).length
    ) ?? chosenAgent
  const accounts = startAccounts(props.state, projectId, agent)
  const frozen = (id: string): boolean => startFrozen(props.state, projectId, id, now)
  const best = bestAccount(
    accounts.filter((account) => !frozen(account.id)).map((account) => account.id),
    limits,
    now
  )
  const [pickedAccount, setPickedAccount] = useState<{ context: string; id: string } | null>(null)
  const accountContext = `${projectId}:${agent}`
  const accountId =
    pickedAccount?.context === accountContext &&
    accounts.some((a) => a.id === pickedAccount.id && !frozen(a.id))
      ? pickedAccount.id
      : best
  const [from, setFrom] = useState<'fresh' | 'existing' | 'ticket'>(props.from ?? 'fresh')
  const [ticket, setTicket] = useState<Ticket | null>(null)
  const [sources, setSources] = useState<ExistingTaskSource[]>([])
  const [picked, setPicked] = useState('')
  const [baseBranch, setBaseBranch] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [chosenFlow, setChosenFlow] = useState<string | null | undefined>(undefined)
  const loadedFlows = useLoaded(
    async () => (await window.moly.readSkills()).skillFlows,
    [],
    'skillFlows.loadFailed'
  )
  const flows = loadedFlows.value
  const flowId = newSessionFlowId(props.state.settings, chosenFlow)
  const flow = flows?.find((entry) => entry.id === flowId)
  const dialogRef = useRef<HTMLDialogElement>(null)
  const titleRef = useRef<HTMLInputElement>(null)
  useEffect(() => {
    dialogRef.current?.showModal()
    titleRef.current?.focus()
  }, [])

  useEffect(() => {
    if (!projectId) return
    let active = true
    const load =
      from === 'existing'
        ? window.moly.listTaskSources(projectId).then((sources) => {
            if (active) setSources(sources)
          })
        : window.moly.getTaskBase(projectId).then((base) => {
            if (active) setBaseBranch(base)
          })
    void load
      .catch((failure: unknown) => {
        if (active) setError(errorMessage(failure))
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [from, projectId])

  const changeSource = (nextFrom: typeof from, nextProjectId: string): void => {
    if (nextFrom === from && nextProjectId === projectId) return
    setFrom(nextFrom)
    setProjectId(nextProjectId)
    setTicket(null)
    setPicked('')
    if (!titleEdited.current) setTitle('')
    setSources([])
    if (nextProjectId !== projectId) setBaseBranch(null)
    setError(null)
    setLoading(nextFrom === 'existing' && Boolean(nextProjectId))
  }

  const base = baseBranch ? shortRef(baseBranch) : ''
  const source = picked === '' ? undefined : sources[Number(picked)]
  const branchRow =
    from !== 'existing'
      ? projectId
        ? { label: t('newTask.createsBranch'), value: base, title: base }
        : null
      : source?.kind === 'worktree'
        ? {
            label: t('newTask.usesWorktree'),
            value: folderOf(source.worktreePath),
            title: source.worktreePath
          }
        : source
          ? { label: t('newTask.createsWorktree'), value: source.branch, title: source.branch }
          : null
  const submit = async (event: FormEvent): Promise<void> => {
    event.preventDefault()
    if (!accountId || busy || (from === 'ticket' ? !ticket : from === 'existing' && !source)) return
    setBusy(true)
    setError(null)
    const flowChoice = chosenFlow === undefined ? {} : { skillFlowId: chosenFlow }
    try {
      await submitNewTask(
        from === 'ticket' && ticket
          ? { projectId, ticket, agent, accountId, ...flowChoice }
          : {
              projectId,
              ...flowChoice,
              title: title.trim(),
              agent,
              accountId,
              ...(from === 'existing' && source ? { source } : {})
            }
      )
    } catch (failure) {
      setError(errorMessage(failure))
      setBusy(false)
    }
  }

  return (
    <dialog
      ref={dialogRef}
      closedby="any"
      aria-labelledby={titleId}
      className="m-auto w-[480px] max-w-[calc(100vw-48px)] rounded-[10px] bg-bg text-fg shadow-pop backdrop:bg-scrim"
      onClose={closeNewTask}
    >
      <form onSubmit={(event) => void submit(event)}>
        <h2 id={titleId} className="px-4 pt-4 text-[13px] font-semibold">
          {t('newTask.title')}
        </h2>
        <div className="grid gap-4 px-4 pt-3 pb-4">
          <div className="seg justify-self-start" role="group" aria-label={t('newTask.source')}>
            <button
              type="button"
              aria-pressed={from === 'fresh'}
              disabled={busy}
              onClick={() => changeSource('fresh', projectId)}
            >
              {t('newTask.fresh')}
            </button>
            <button
              type="button"
              aria-pressed={from === 'existing'}
              disabled={busy}
              onClick={() => changeSource('existing', projectId)}
            >
              {t('newTask.existing')}
            </button>
            <button
              type="button"
              aria-pressed={from === 'ticket'}
              disabled={busy}
              onClick={() => changeSource('ticket', projectId)}
            >
              {t('tickets.fromTicket')}
            </button>
          </div>
          {from === 'ticket' ? (
            <TicketPicker
              key={projectId}
              projectId={projectId}
              selected={ticket}
              onSelect={setTicket}
              disabled={busy}
            />
          ) : (
            <label className="field">
              {t('newTask.titleLabel')}
              <input
                ref={titleRef}
                className="input"
                value={title}
                placeholder={t('newTask.titlePlaceholder')}
                onChange={(event) => {
                  titleEdited.current = true
                  setTitle(event.target.value)
                }}
              />
            </label>
          )}
          {props.projectId === null &&
            (props.spaceId !== undefined || props.state.projects.length > 1) && (
              <label className="field">
                {t('newTask.project')}
                <select
                  className="input"
                  value={projectId}
                  onChange={(event) => changeSource(from, event.target.value)}
                >
                  {choices.map((project) => (
                    <option key={project.id} value={project.id}>
                      {props.spaceId === undefined
                        ? projectLabel(props.state, project)
                        : projectName(props.state, project)}
                    </option>
                  ))}
                </select>
              </label>
            )}
          {from === 'existing' && (
            <label className="field">
              {t('newTask.pickExisting')}
              {!loading && sources.length === 0 && !error ? (
                <span className="text-xs font-normal text-muted">{t('newTask.noExisting')}</span>
              ) : (
                <select
                  className={`input ${source ? 'num' : 'text-muted'}`}
                  title={source?.kind === 'worktree' ? source.worktreePath : undefined}
                  value={picked}
                  disabled={busy || loading}
                  onChange={(event) => {
                    setPicked(event.target.value)
                    if (!titleEdited.current)
                      setTitle(event.target.value && sources[Number(event.target.value)].branch)
                  }}
                >
                  <option value="">
                    {t(loading ? 'newTask.loadingExisting' : 'newTask.chooseExisting')}
                  </option>
                  {sources.map((source, index) => (
                    <option key={index} value={index}>
                      {source.kind === 'worktree'
                        ? t('newTask.worktreeOption', {
                            branch: source.branch,
                            folder: folderOf(source.worktreePath)
                          })
                        : t('newTask.branchOption', { branch: source.branch })}
                    </option>
                  ))}
                </select>
              )}
            </label>
          )}
          <div role="radiogroup" aria-label={t('newTask.agent')} className="field">
            {t('newTask.agent')}
            <div className="flex gap-2">
              {AGENT_KINDS.map((option) => {
                const missing = startAccounts(props.state, projectId, option).length === 0
                return (
                  <button
                    key={option}
                    type="button"
                    role="radio"
                    aria-checked={agent === option}
                    disabled={missing}
                    title={
                      missing ? t('newTask.noAccount', { agent: agentName(option) }) : undefined
                    }
                    onClick={() => setAgent(option)}
                    className={`flex flex-1 items-center gap-2 rounded-md border px-2.5 py-2 font-normal disabled:opacity-50 ${agent === option ? 'border-accent bg-sel' : 'border-line-strong'}`}
                  >
                    <VendorPlate agent={option} />
                    {agentName(option)}
                  </button>
                )
              })}
            </div>
          </div>
          <div role="radiogroup" aria-label={t('newTask.account')} className="field">
            {t('newTask.account')}
            <div className="flex flex-wrap gap-2">
              {!accounts.length ? (
                <span className="font-normal text-muted">
                  {t('newTask.noAccount', { agent: agentName(agent) })}
                </span>
              ) : (
                accounts.map((account) => (
                  <button
                    key={account.id}
                    type="button"
                    role="radio"
                    aria-checked={accountId === account.id}
                    disabled={busy || frozen(account.id)}
                    title={accountTooltip(snapshotOf(limits, account.id), new Date(now))}
                    onClick={() => setPickedAccount({ context: accountContext, id: account.id })}
                    className={`rounded-md border px-2.5 py-1.5 text-xs font-normal ${accountId === account.id ? 'border-accent bg-sel' : 'border-line-strong'}`}
                  >
                    <StartAccount
                      account={account}
                      now={now}
                      snapshot={snapshotOf(limits, account.id)}
                      best={best === account.id}
                      frozen={frozen(account.id)}
                    />
                  </button>
                ))
              )}
            </div>
          </div>
          {flows && flows.length > 0 && (
            <label className="field">
              {t('skillFlows.forSession')}
              <select
                className="input"
                aria-label={t('skillFlows.forSession')}
                value={flow?.id ?? ''}
                disabled={busy}
                onChange={(event) => setChosenFlow(event.target.value || null)}
              >
                <option value="">{t('skillFlows.none')}</option>
                {flows.map((entry) => (
                  <option key={entry.id} value={entry.id}>
                    {entry.name}
                  </option>
                ))}
              </select>
              {flow && (
                <span className="text-xs font-normal text-muted">
                  {[...flow.skills, t('skillFlows.fixesStep')].join(' → ')}
                </span>
              )}
            </label>
          )}
          {branchRow && (
            <p className="flex h-8 items-center gap-2 rounded-md bg-bg-well px-2.5 text-xs text-muted">
              <GitBranch className="lucide size-3.5" />
              {branchRow.label}
              <span className="num min-w-0 truncate text-fg" title={branchRow.title}>
                {branchRow.value}
              </span>
            </p>
          )}
          {(error ?? loadedFlows.error) && (
            <p role="alert" className="text-xs text-st-error">
              {error ?? loadedFlows.error}
            </p>
          )}
        </div>
        <footer className="flex justify-end gap-2 border-t border-line px-4 py-3">
          <button type="button" className="btn" onClick={() => dialogRef.current?.close()}>
            {t('common.cancel')}
          </button>
          <button
            type="submit"
            className="btn btn-primary"
            aria-busy={busy}
            disabled={
              !projectId ||
              !accountId ||
              (from === 'ticket' ? !ticket : from === 'existing' && (loading || !source))
            }
          >
            {busy ? t('newTask.creating') : t('newTask.create')}
          </button>
        </footer>
      </form>
    </dialog>
  )
}

function folderOf(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1)
}
