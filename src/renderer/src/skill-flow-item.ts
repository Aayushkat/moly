import { isLiveSession } from '../../shared/sessions'
import type { Session, WorkItem } from '../../shared/types'
import { plural, t } from './strings/t'

export type Pip = 'passed' | 'self-check' | 'running' | 'waiting'

// Whether the session's header and right-hand panel offer the Skill flow.
export function hasSkillFlow(session: Session): boolean {
  return isLiveSession(session) && Boolean(session.skillFlow ?? session.work)
}

export function isOpenItem(item: WorkItem): boolean {
  return item.state !== 'done'
}

export function needsLook(item: WorkItem): boolean {
  return (item.state === 'stuck' && !item.dismissed) || (item.importantDeclined ?? 0) > 0
}

// One pip per step, then one for the fixes once there are any. Only a checking item has a step running.
export function itemPips(item: WorkItem): Pip[] {
  const waiting = item.steps.map(({ status }) => status === 'waiting')
  const running = item.state === 'checking' ? waiting.indexOf(true) : -1
  const pips: Pip[] = item.steps.map(({ status }, index) =>
    status === 'waiting' ? (index === running ? 'running' : 'waiting') : status
  )
  if (item.fixes === 'none') return pips
  const checksIn = !waiting.includes(true)
  const fixes =
    item.fixes === 'passed'
      ? 'passed'
      : checksIn && item.state === 'checking'
        ? 'running'
        : 'waiting'
  return [...pips, fixes]
}

// The first step not passed yet, as a position among all pips; null once none is left.
export function stepPosition(item: WorkItem): { n: number; of: number } | null {
  if (item.state !== 'checking') return null
  const pips = itemPips(item)
  const index = pips.findIndex((pip) => pip === 'running' || pip === 'waiting')
  return index < 0 ? null : { n: index + 1, of: pips.length }
}

export function itemStatus(item: WorkItem): string {
  if (item.state === 'stuck') return plural('work.status.stuck', item.nudges)
  if (item.state === 'checking') {
    const position = stepPosition(item)
    return position ? t('work.status.checkingStep', position) : t('work.status.checking')
  }
  return t(`work.status.${item.state}`)
}
