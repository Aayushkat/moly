import type { SessionSkillFlow, SessionWork } from '../../shared/types'
import { t, tEnglish } from '../../renderer/src/strings/t'

export function describeFlowChange(before: string[], after: string[]): string {
  const added = after.flatMap((skill, index) =>
    before.includes(skill)
      ? []
      : [
          index === 0
            ? tEnglish('work.flow.addedFirst', { skill })
            : tEnglish('work.flow.added', { skill, after: after[index - 1] })
        ]
  )
  const removed = before.filter((skill) => !after.includes(skill))
  const kept = (skills: string[], other: string[]): string =>
    skills.filter((skill) => other.includes(skill)).join('\n')
  return [
    ...added,
    ...(removed.length
      ? [tEnglish('work.flow.removed', { skills: new Intl.ListFormat('en').format(removed) })]
      : []),
    ...(kept(before, after) === kept(after, before) ? [] : [tEnglish('work.flow.reordered')])
  ].join('; ')
}

// Only items still being built take the new steps: an item whose checks have started keeps its own.
export function withBuildingSteps(
  work: SessionWork | undefined,
  skills: string[]
): SessionWork | undefined {
  return (
    work && {
      ...work,
      items: work.items.map((item) =>
        item.state === 'building'
          ? { ...item, steps: skills.map((skill) => ({ skill, status: 'waiting', findings: 0 })) }
          : item
      )
    }
  )
}

export function editFlow(
  flow: SessionSkillFlow,
  work: SessionWork | undefined,
  skills: string[]
): { flow: SessionSkillFlow; work: SessionWork | undefined; line: string | null } {
  if (skills.length === 0 || new Set(skills).size !== skills.length)
    throw new Error(t('work.flow.invalid'))
  const change = describeFlowChange(flow.skills, skills)
  return {
    flow: { ...flow, skills },
    work: withBuildingSteps(work, skills),
    line: change
      ? tEnglish('work.flow.changed', {
          change,
          steps: [...skills, tEnglish('skillFlows.fixesStep')].join(', ')
        })
      : null
  }
}
