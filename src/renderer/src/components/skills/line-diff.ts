import { plural } from '../../strings/t'
import type { SkillFileEdit } from '../../../../shared/types'
import { splitLines, withoutLineEnd } from '../../../../shared/lines'

const MAX_DIFF_CELLS = 1_000_000
const MAX_DIFF_LINES = 2000

type Line = { kind: 'context' | 'removed' | 'added' | 'note'; text: string }

function split(text: string | null): string[] {
  if (text === null || text === '') return []
  return splitLines(withoutLineEnd(text))
}

function replacement(values: string[], kind: 'removed' | 'added'): Line[] {
  const limit = MAX_DIFF_LINES / 2
  const result = values
    .slice(0, limit)
    .map((text): Line => ({ kind, text: `${kind === 'removed' ? '-' : '+'} ${text}` }))
  if (values.length > limit)
    result.push({ kind: 'note', text: plural('skills.diffLinesOmitted', values.length - limit) })
  return result
}

export function lines(file: Pick<SkillFileEdit, 'before' | 'after'>): Line[] {
  const originalBefore = split(file.before)
  const originalAfter = split(file.after)
  let start = 0
  while (
    start < originalBefore.length &&
    start < originalAfter.length &&
    originalBefore[start] === originalAfter[start]
  )
    start++
  let endBefore = originalBefore.length
  let endAfter = originalAfter.length
  while (
    endBefore > start &&
    endAfter > start &&
    originalBefore[endBefore - 1] === originalAfter[endAfter - 1]
  ) {
    endBefore--
    endAfter--
  }
  const before = originalBefore.slice(start, endBefore)
  const after = originalAfter.slice(start, endAfter)
  if (!before.length && !after.length) return []
  const prefix: Line[] = start ? [{ kind: 'context', text: `  ${originalBefore[start - 1]}` }] : []
  const suffix: Line[] =
    endBefore < originalBefore.length
      ? [{ kind: 'context', text: `  ${originalBefore[endBefore]}` }]
      : []
  if (
    before.length + after.length > MAX_DIFF_LINES ||
    (before.length + 1) * (after.length + 1) > MAX_DIFF_CELLS
  ) {
    return [...prefix, ...replacement(before, 'removed'), ...replacement(after, 'added'), ...suffix]
  }
  const lengths = Array.from({ length: before.length + 1 }, () => new Uint32Array(after.length + 1))
  for (let i = before.length - 1; i >= 0; i--) {
    for (let j = after.length - 1; j >= 0; j--) {
      lengths[i][j] =
        before[i] === after[j]
          ? lengths[i + 1][j + 1] + 1
          : Math.max(lengths[i + 1][j], lengths[i][j + 1])
    }
  }
  const result: Line[] = [...prefix]
  let i = 0
  let j = 0
  while (i < before.length || j < after.length) {
    if (i < before.length && j < after.length && before[i] === after[j]) {
      result.push({ kind: 'context', text: `  ${before[i++]}` })
      j++
    } else if (
      i < before.length &&
      (j === after.length || lengths[i + 1][j] >= lengths[i][j + 1])
    ) {
      result.push({ kind: 'removed', text: `- ${before[i++]}` })
    } else {
      result.push({ kind: 'added', text: `+ ${after[j++]}` })
    }
  }
  result.push(...suffix)
  return result.filter(
    (line, index) =>
      line.kind !== 'context' ||
      (index > 0 && result[index - 1].kind !== 'context') ||
      (index + 1 < result.length && result[index + 1].kind !== 'context')
  )
}
