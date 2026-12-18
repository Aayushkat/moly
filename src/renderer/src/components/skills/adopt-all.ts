import type { ForeignSkill, SkillAdoptionResult, SkillsTarget } from '../../../../shared/types'
import { failure } from '../../format'
import { t } from '../../strings/t'

export const SKIP_REASONS = [
  'link',
  'suite',
  'synced',
  'unreadable',
  'large',
  'inLibrary',
  'conflict'
] as const

export type SkipReason = (typeof SKIP_REASONS)[number]
export type Skipped = Record<SkipReason, string[]>

export const emptySkipped = (): Skipped => ({
  link: [],
  suite: [],
  synced: [],
  unreadable: [],
  large: [],
  inLibrary: [],
  conflict: []
})

export interface AdoptPlan {
  add: { target: SkillsTarget; skill: ForeignSkill }[]
  skipped: Skipped
}

function skipReason(skill: ForeignSkill, library: ReadonlySet<string>): SkipReason | null {
  if (skill.link) return 'link'
  if (!skill.key || !skill.hash) return 'unreadable'
  if (skill.oversized) return 'large'
  return library.has(skill.name) ? 'inLibrary' : null
}

const readable = (skill: ForeignSkill): boolean => !skill.link && Boolean(skill.hash)

// The same name and content in several targets is one skill: adopting it places every copy.
// A name is in conflict when any copy anywhere, not only in these targets, has other content.
export function planAdoptAll(
  targets: readonly SkillsTarget[],
  library: ReadonlySet<string>,
  everywhere: readonly SkillsTarget[] = targets
): AdoptPlan {
  const skipped = emptySkipped()
  const candidates: AdoptPlan['add'] = []
  for (const target of targets) {
    for (const skill of target.foreign) {
      const reason = skipReason(skill, library)
      if (reason) skipped[reason].push(skill.name)
      else candidates.push({ target, skill })
    }
    skipped.suite.push(...target.suites.map((suite) => suite.name))
    skipped.synced.push(...target.synced.map((skill) => skill.name))
  }
  const hashes = Map.groupBy(
    everywhere.flatMap((target) => target.foreign).filter(readable),
    (skill) => skill.name
  )
  const add: AdoptPlan['add'] = []
  for (const [name, copies] of Map.groupBy(candidates, ({ skill }) => skill.name)) {
    const hash = copies[0].skill.hash
    if (hashes.get(name)?.some((skill) => skill.hash !== hash)) skipped.conflict.push(name)
    else add.push(copies[0])
  }
  return { add, skipped }
}

export const skippedCount = (skipped: Skipped): number => Object.values(skipped).flat().length

export interface AdoptReport {
  added: string[]
  skipped: Skipped
  failed: { name: string; message: string }[]
  remaining: number
}

export interface AdoptRun {
  adopt: (target: SkillsTarget, key: string) => Promise<SkillAdoptionResult>
  cancelled: () => boolean
  progress: (done: number) => void
}

// Skills go through the single "Add to library" path one by one; one failure never stops the rest.
export async function runAdoptAll(plan: AdoptPlan, run: AdoptRun): Promise<AdoptReport> {
  const report: AdoptReport = {
    added: [],
    skipped: structuredClone(plan.skipped),
    failed: [],
    remaining: 0
  }
  for (const [index, { target, skill }] of plan.add.entries()) {
    if (run.cancelled()) {
      report.remaining = plan.add.length - index
      break
    }
    run.progress(index)
    try {
      const result = await run.adopt(target, skill.key ?? '')
      if (result.kind === 'exists') report.skipped.inLibrary.push(result.name)
      else {
        if (result.failed.length)
          report.failed.push({
            name: skill.name,
            message: result.failed.map((item) => item.message).join(' ')
          })
        if (result.placements.length) report.added.push(result.name)
      }
    } catch (error) {
      report.failed.push({ name: skill.name, message: failure(error, t('skills.adoptFailed')) })
    }
  }
  return report
}
