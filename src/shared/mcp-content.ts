import { isRecord } from './record'

// codex-acp reports an MCP tool result as {result: {content: [...]}, error}; other tools return
// {content: [...]} or the bare item array.
export function mcpItems(value: unknown): unknown[] | null {
  const items = Array.isArray(value)
    ? value
    : isRecord(value)
      ? (value.content ?? (isRecord(value.result) ? value.result.content : undefined))
      : undefined
  return Array.isArray(items) ? items : null
}

export function imageItem(value: unknown): { data: string; mimeType: string } | null {
  if (!isRecord(value) || value.type !== 'image') return null
  const { data, mimeType } = value
  return typeof data === 'string' && typeof mimeType === 'string' ? { data, mimeType } : null
}

export function textItem(value: unknown): string {
  return isRecord(value) && value.type === 'text' && typeof value.text === 'string'
    ? value.text
    : ''
}
