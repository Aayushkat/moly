import { t } from '../../renderer/src/strings/t'
import { splitLines, withoutLineEnd } from '../../shared/lines'

export interface SkillFormatInput {
  name: string
  description: string
  compatibility: string | null
  folder?: string
}

export type SkillFormatRule =
  | 'nameLength'
  | 'nameCapitals'
  | 'nameCharacters'
  | 'nameHyphenEdge'
  | 'nameDoubleHyphen'
  | 'nameFolder'
  | 'descriptionLength'
  | 'compatibilityLength'

export interface SkillFormatIssue {
  rule: SkillFormatRule
  message: string
}

const characterCount = (text: string): number => [...text].length

export function checkSkillFormat({
  name,
  description,
  compatibility,
  folder
}: SkillFormatInput): SkillFormatIssue[] {
  const broken: SkillFormatRule[] = []
  const nameLength = characterCount(name)
  const descriptionLength = characterCount(description)
  if (nameLength < 1 || nameLength > 64) broken.push('nameLength')
  if (/[A-Z]/.test(name)) broken.push('nameCapitals')
  if (/[^a-z0-9-]/.test(name.replace(/[A-Z]/g, ''))) broken.push('nameCharacters')
  if (name.startsWith('-') || name.endsWith('-')) broken.push('nameHyphenEdge')
  if (name.includes('--')) broken.push('nameDoubleHyphen')
  if (folder !== undefined && folder !== name) broken.push('nameFolder')
  if (descriptionLength < 1 || descriptionLength > 1024) broken.push('descriptionLength')
  if (compatibility !== null && characterCount(compatibility) > 500)
    broken.push('compatibilityLength')
  return broken.map((rule) => ({ rule, message: t(`skills.format.${rule}`) }))
}

export function isLongSkill(text: string): boolean {
  return splitLines(withoutLineEnd(text)).length > 500
}

export class SkillFormatRefusal extends Error {
  constructor(name: string, issues: SkillFormatIssue[]) {
    super(
      t('skills.formatRefused', { name, reasons: issues.map((issue) => issue.message).join('; ') })
    )
  }
}
