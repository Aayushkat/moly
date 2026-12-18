import type { SessionSkillFlow } from '../../shared/types'
import { TESTS_ONLY_STEP } from '../../shared/work-step'
import { tEnglish } from '../../renderer/src/strings/t'
import type { CheckerBrief } from './fresh-checks'

export function skillFlowRules(flow: SessionSkillFlow): string[] {
  return [
    tEnglish('work.preamble.items'),
    tEnglish('work.preamble.steps', {
      steps: [...flow.skills, tEnglish('skillFlows.fixesStep')].join(', ')
    }),
    tEnglish(flow.fresh ? 'work.preamble.apart' : 'work.preamble.checks'),
    tEnglish('work.preamble.fixes'),
    ...(flow.fresh ? [tEnglish('work.preamble.recheck')] : [])
  ]
}

export function checkerRules({ title, item, skill, material, earlier }: CheckerBrief): string[] {
  return [
    tEnglish('work.checker.rules.role'),
    'document' in material
      ? tEnglish('work.checker.rules.document', { title, document: material.document })
      : tEnglish('work.checker.rules.changes', { title, ...material }),
    ...(earlier
      ? [
          tEnglish('work.checker.rules.earlier'),
          ...earlier.map(({ id, where, finding }) =>
            tEnglish('work.checker.remark', { id, where, finding })
          ),
          tEnglish('work.checker.rules.recheckReport', { item, skill })
        ]
      : [
          skill === TESTS_ONLY_STEP
            ? tEnglish('work.checker.rules.testsOnly')
            : tEnglish('work.checker.rules.skill', { skill }),
          tEnglish('work.checker.rules.report', { item, skill })
        ])
  ]
}
