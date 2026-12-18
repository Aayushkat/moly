import { escapeRegExp } from '../../shared/reg-exp'
import { en } from './strings/en'

export interface SessionMessage {
  sender: { label: string; id: string }
  text: string
}

// Mirrors comms.envelope as used by envelope() in src/main/comms/messenger.ts.
const header = en.comms.envelope
  .split('{text}')[0]
  .split(/(\{label\}|\{id\}|\{taskTitle\})/)
  .map((part) => {
    if (part === '{label}') return '(.*?)'
    if (part === '{id}') return '([^()\\n]+)'
    if (part === '{taskTitle}') return '[^\\n]*'
    return escapeRegExp(part)
  })
  .join('')

// Each part is one message Moly delivered; a header inside a body is never a boundary.
export function sessionMessages(parts: readonly string[]): SessionMessage[] {
  return parts.flatMap((part) => {
    const match = new RegExp(`^${header}`).exec(part)
    return match
      ? [{ sender: { label: match[1], id: match[2] }, text: part.slice(match[0].length) }]
      : []
  })
}

export function messagePreview(message: SessionMessage): string {
  const line = message.text.split(/\r?\n/)[0]
  const from = `${en.chat.fromSession} ${message.sender.label} · `
  if (line.startsWith(from)) return line.slice(from.length)
  const prefix = `${message.sender.label} `
  return line.startsWith(prefix) ? line.slice(prefix.length) : line
}
