import type { SkillImportInput } from '../../../../shared/types'

export function detectSource(value: string): SkillImportInput['kind'] | null {
  const text = value.trim()
  if (/^https?:\/\/[^\s?#]+\.(zip|skill)([?#]\S*)?$/i.test(text)) return null
  if (/^((https|ssh):\/\/\S+|git@[a-zA-Z0-9.-]+:[^/\s]\S*)$/.test(text)) return 'git'
  if (!text.startsWith('/') && !text.startsWith('~/')) return null
  return /\.(zip|skill)$/i.test(text) ? 'zip' : 'folder'
}
