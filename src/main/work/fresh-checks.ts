import type { AppState, CheckerRole, Session, SessionSkillFlow, WorkItem } from '../../shared/types'
import { hasWorkRunning, isLiveSession } from '../../shared/sessions'
import { tEnglish } from '../../renderer/src/strings/t'
import { chainOf } from './chain'
import { flowSession } from './flow-session'
import { MAX_NUDGES } from './nudge-policy'
import { itemStatus, type ItemChecks } from './work-items'

export interface CheckerView {
  checker: Session
  role: CheckerRole
  // The live session of the checked chain; null once that chain is gone or has no skill flow.
  owner: Session | null
  // The checked item in the owner's work; null once it is gone.
  item: WorkItem | null
}

export interface CheckerBrief {
  title: string
  ticket?: string
  spec?: { goal: string; ticket?: string; outcome: string; approach: string }
  item: string
  skill: string
  material:
    { document: string } | { branch: string; base: string } | { branch: string; merge: string }
  // The earlier remarks a re-check rules on; absent for a full check.
  earlier?: { id: string; where: string; finding: string }[]
}

export function checkerOf(state: AppState, sessionId: string): CheckerView | null {
  const checker = state.sessions.find(({ id }) => id === sessionId)
  const role = checker?.checker
  if (!checker || !role || !isLiveSession(checker)) return null
  const owner =
    state.sessions.find(
      (session) => chainOf(session) === role.chain && flowSession(state, session.id) !== null
    ) ?? null
  const item = owner?.work?.items.find(({ id }) => id === role.item) ?? null
  return { checker, role, owner, item }
}

type CheckerState = Pick<AppState, 'sessions' | 'pendingPrompts'>

// The steps of an item a live checker is on; one that gave up after its reminders holds none.
function heldSteps(state: CheckerState, chain: string, item: string): Set<string> {
  return new Set(
    state.sessions.flatMap((session) => {
      const role = session.checker
      return role &&
        isLiveSession(session) &&
        checkerWorking(state, session) &&
        role.chain === chain &&
        role.item === item &&
        role.reminders <= MAX_NUDGES
        ? [role.step]
        : []
    })
  )
}

// The steps of a built item that no live checker holds yet; none unless the flow checks in fresh sessions.
export function checksToStart(
  flow: SessionSkillFlow,
  item: WorkItem,
  state: CheckerState,
  chain: string
): string[] {
  if (!flow.fresh || item.state !== 'checking') return []
  const held = heldSteps(state, chain, item.id)
  return item.steps
    .filter(({ skill, status }) => status === 'waiting' && !held.has(skill))
    .map(({ skill }) => skill)
}

// A check of the builder's work waits with no live checker on it: its checker gave up or never started.
export function checksUnattended(builder: Session, state: CheckerState): boolean {
  const flow = builder.skillFlow
  if (!flow) return false
  const chain = chainOf(builder)
  return (builder.work?.items ?? []).some(
    (item) => checksToStart(flow, item, state, chain).length > 0
  )
}

// The items whose waiting checks a live checker is on, so the session that wrote them waits for the
// remarks instead of being nudged.
export function checkedApart(state: CheckerState, chain: string, items: WorkItem[]): Set<string> {
  return new Set(
    items
      .filter((item) => {
        const held = heldSteps(state, chain, item.id)
        return item.steps.some(({ skill, status }) => status === 'waiting' && held.has(skill))
      })
      .map(({ id }) => id)
  )
}

// Idle checkers with nothing left to do: reported, without a live session to check for, or whose
// step no longer waits. Running ones go at their own turn end.
export function staleCheckers(state: AppState): string[] {
  return state.sessions.flatMap((session) => {
    const view = checkerOf(state, session.id)
    if (!view || hasWorkRunning(session)) return []
    return !checkerWorking(state, session) || view.role.reported || !stepWaiting(view)
      ? [session.id]
      : []
  })
}

function checkerWorking(state: CheckerState, session: Session): boolean {
  return (
    hasWorkRunning(session) ||
    (session.status !== 'error' &&
      session.quitWork === undefined &&
      state.pendingPrompts.some(
        (prompt) =>
          prompt.sessionId === session.id && prompt.status === 'queued' && prompt.startsTurn
      ))
  )
}

export function checkerRefusal(
  role: CheckerRole,
  input: { item: string; step: string }
): string | null {
  const vars = { item: role.item, step: role.step }
  if (input.item !== role.item || input.step !== role.step)
    return tEnglish('work.checker.otherItem', vars)
  return role.reported ? tEnglish('work.checker.reported', vars) : null
}

export function stepWaiting({ item, role }: CheckerView): boolean {
  return (
    item?.steps.some(({ skill, status }) => skill === role.step && status === 'waiting') ?? false
  )
}

// Once the last check of an item is in, its builder gets every remark still waiting for a decision.
export function fixesPrompt(item: WorkItem, checks: ItemChecks): string | null {
  if (item.state !== 'checking' || item.steps.some(({ status }) => status === 'waiting'))
    return null
  const { undecided } = itemStatus(item, checks)
  if (!undecided.length) return null
  return [
    tEnglish('work.checker.fixes', { title: item.title, item: item.id }),
    ...undecided.map(({ id, where, finding }) =>
      tEnglish('work.checker.remark', { id, where, finding })
    )
  ].join('\n')
}

export type CheckerNext = 'remove' | 'replace' | 'remind' | 'give-up' | 'wait'

// A checker goes once it reported or its step needs it no more. One that ends a clean turn without a
// report is reminded MAX_NUDGES times; the next such turn gives up once, and later ones are left be.
export function afterCheckerTurn(i: {
  reported: boolean
  waiting: boolean
  cleanEnd: boolean
  failed: boolean
  continuing: boolean
  reminders: number
}): CheckerNext {
  if (i.reported || !i.waiting) return 'remove'
  if (i.continuing) return 'wait'
  if (i.failed) return 'replace'
  if (!i.cleanEnd) return 'wait'
  if (i.reminders < MAX_NUDGES) return 'remind'
  return i.reminders === MAX_NUDGES ? 'give-up' : 'wait'
}

export function checkerBrief(
  state: AppState,
  session: Session,
  spec?: CheckerBrief['spec']
): CheckerBrief | undefined {
  const view = checkerOf(state, session.id)
  const task = state.tasks.find(({ id }) => id === session.taskId)
  if (!view?.item || !task) return undefined
  const { item } = view
  const document = view.owner?.skillFlow?.fresh?.document
  const { recheck } = item
  return {
    title: item.title,
    ...(item.ticket || task.ticket ? { ticket: item.ticket ?? task.ticket?.id } : {}),
    ...(spec ? { spec } : {}),
    item: item.id,
    skill: view.role.step,
    material: document
      ? { document }
      : recheck?.merge
        ? { branch: task.branch, merge: recheck.commit }
        : { branch: task.branch, base: recheck?.commit ?? task.baseCommit ?? task.baseRef },
    ...(recheck ? { earlier: recheck.remarks } : {})
  }
}
