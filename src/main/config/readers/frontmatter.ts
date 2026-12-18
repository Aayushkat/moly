import { parse } from 'yaml'
import { isRecord } from '../../../shared/record'

export interface Frontmatter {
  present: boolean
  name: string | null
  description: string | null
  compatibility: string | null
  body: string
  malformed: boolean
}

const BLOCK = /^---\r?\n(?:([\s\S]*?)\r?\n)?---[ \t]*(?:\r?\n|$)/

const BLANK = { name: null, description: null, compatibility: null }

export function parseFrontmatter(text: string): Frontmatter {
  text = text.replace(/^\uFEFF/, '')
  const match = BLOCK.exec(text)
  if (!match) return { present: false, ...BLANK, body: text, malformed: false }
  const body = text.slice(match[0].length)
  let data: unknown
  try {
    data = parse(match[1] ?? '')
  } catch {
    return { present: true, ...BLANK, body, malformed: true }
  }
  const field = (key: string): string | null => {
    const value = isRecord(data) ? data[key] : undefined
    return typeof value === 'string' ? value.trim() : null
  }
  return {
    present: true,
    name: field('name'),
    description: field('description'),
    compatibility: field('compatibility'),
    body,
    malformed: false
  }
}
