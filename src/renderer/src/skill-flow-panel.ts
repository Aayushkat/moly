import type { SessionWork, WorkChecks, WorkItem, WorkRemark } from '../../shared/types'
import { stepName, TESTS_ONLY_STEP } from '../../shared/work-step'
import { isOpenItem, itemPips, itemStatus, needsLook, type Pip } from './skill-flow-item'
import { worthALook, type LookEntry } from './skill-flow-look'
import { plural, t, type PluralBase, type StringKey } from './strings/t'

export interface SkillRow {
  name: string
  state: 'done' | 'running' | 'waiting'
  selfCheck: boolean
  summary: string
  remarks: WorkRemark[]
}

export interface PanelItem {
  id: string
  title: string
  ticket?: string
  status: string
  pips: Pip[]
  look: LookEntry[]
  rows: SkillRow[]
}

export interface PanelView {
  counts: string
  open: PanelItem[]
  unchecked: string[]
  done: { label: string; summary: string } | null
}

export function remarkSummary(
  remarks: WorkRemark[],
  found: number,
  noun: PluralBase<StringKey> = 'work.panel.remarks'
): string {
  if (remarks.length === 0 && found === 0) return t('work.panel.noRemarks')
  const fixed = remarks.filter(({ outcome }) => outcome === 'fixed').length
  const declined = remarks.filter(({ outcome }) => outcome === 'declined').length
  return [
    plural(noun, remarks.length || found),
    ...(fixed ? [t('work.panel.fixed', { count: fixed })] : []),
    ...(declined ? [t('work.panel.declined', { count: declined })] : [])
  ].join(' · ')
}

export function skillRows(item: WorkItem, reported: WorkChecks[string] | undefined): SkillRow[] {
  const pips = itemPips(item)
  const rows = item.steps.map(({ skill, status, findings }, index): SkillRow => {
    const remarks = reported?.find((step) => step.skill === skill)?.remarks ?? []
    const name = stepName(skill)
    if (status === 'waiting') {
      const running = pips[index] === 'running'
      return {
        name,
        state: running ? 'running' : 'waiting',
        selfCheck: false,
        summary: t(running ? 'work.panel.running' : 'work.panel.waiting'),
        remarks
      }
    }
    return {
      name,
      state: 'done',
      selfCheck: status === 'self-check',
      summary:
        skill === TESTS_ONLY_STEP
          ? testsOnlySummary(remarks, findings)
          : remarkSummary(remarks, findings),
      remarks
    }
  })
  const checksPending = item.steps.some(({ status }) => status === 'waiting')
  if (item.fixes === 'none' && !checksPending) return rows
  const fixes: Pick<SkillRow, 'state' | 'summary'> =
    item.fixes === 'passed'
      ? { state: 'done', summary: t('work.panel.fixesDone') }
      : item.fixes === 'waiting'
        ? {
            state: pips.at(-1) === 'running' ? 'running' : 'waiting',
            summary: t('work.panel.fixesWaiting')
          }
        : { state: 'waiting', summary: t('work.panel.afterChecks') }
  return [...rows, { name: t('work.panel.fixesStep'), selfCheck: false, remarks: [], ...fixes }]
}

function testsOnlySummary(remarks: WorkRemark[], found: number): string {
  const checked = t('work.panel.testsOnlyChecked')
  return remarks.length === 0 && found === 0
    ? checked
    : `${checked} · ${remarkSummary(remarks, found)}`
}

// Open items (and done ones that need a look) by name, then the unchecked files and the done total.
export function panelView(work: SessionWork, checks: WorkChecks | undefined): PanelView {
  const shown = work.items.filter((item) => isOpenItem(item) || needsLook(item))
  const done = work.items.filter((item) => !shown.includes(item))
  const found = done.reduce((sum, { counts }) => sum + counts.found, 0)
  const applied = done.reduce((sum, { counts }) => sum + counts.applied, 0)
  return {
    counts: t('work.panel.counts', {
      open: work.items.filter(isOpenItem).length,
      done: work.items.filter((item) => !isOpenItem(item)).length
    }),
    open: shown.map((item) => ({
      id: item.id,
      title: item.title,
      ...(item.ticket ? { ticket: item.ticket } : {}),
      status: itemStatus(item),
      pips: itemPips(item),
      look: worthALook(item, checks?.[item.id]),
      rows: skillRows(item, checks?.[item.id])
    })),
    unchecked: work.unchecked,
    done:
      done.length === 0
        ? null
        : {
            label: t('work.panel.done', { count: done.length }),
            summary: t('work.line.remarksFixed', {
              remarks: plural('work.findings', found),
              fixed: applied
            })
          }
  }
}
