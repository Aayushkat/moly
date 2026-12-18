import { isRecord } from './record'
import { tEnglish } from '../renderer/src/strings/english'

// The chat reads the called commands back from the result text, so the template keeps
// {commands} at its end and everything before it is the line's fixed prefix.
const CALLED_PREFIX = tEnglish('comms.script.called', { commands: '' })

/** The last line of a script's result: each command it called once, in order, with a count. */
export function calledLine(commands: readonly string[]): string {
  if (commands.length === 0) return tEnglish('comms.script.calledNone')
  const counts = new Map<string, number>()
  for (const command of commands) counts.set(command, (counts.get(command) ?? 0) + 1)
  const named = [...counts].map(([command, count]) =>
    count === 1 ? command : `${command} ×${count}`
  )
  return tEnglish('comms.script.called', { commands: named.join(', ') })
}

/** The commands a script result names, as its last line lists them; null when it names none. */
export function calledCommands(resultText: string): string | null {
  const line = resultText.split(/\r?\n/).findLast((line) => line.startsWith(CALLED_PREFIX))
  return line ? line.slice(CALLED_PREFIX.length).trim() || null : null
}

const SCRIPT_TOOL = /^(?:mcp__molylab__|mcp\.molylab\.|molylab__)(moly_search|moly_read|moly_run)$/

type ScriptTool = 'moly_search' | 'moly_read' | 'moly_run'

export function molyScriptTool(call: {
  title?: string | null
  _meta?: Record<string, unknown> | null
}): ScriptTool | null {
  const meta = call._meta?.claudeCode
  const name = (isRecord(meta) ? meta.toolName : null) ?? call.title
  return typeof name === 'string'
    ? ((SCRIPT_TOOL.exec(name)?.[1] as ScriptTool | undefined) ?? null)
    : null
}

export function scriptDescription(rawInput: unknown): string | null {
  if (!isRecord(rawInput)) return null
  const input = isRecord(rawInput.arguments) ? rawInput.arguments : rawInput
  const description = input.description
  return typeof description === 'string' ? description.trim() || null : null
}
