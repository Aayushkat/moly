import { molyScriptTool } from './moly-scripts'
import type { PermissionPolicy, PermissionRequest } from './types'

export type AskedCall = Pick<PermissionRequest, 'title' | 'toolCall'>

export function pickOptionId(
  options: { optionId: string; kind: string }[],
  want: 'allow' | 'allow_always' | 'reject'
): string | null {
  if (want === 'allow_always') {
    return options.find((option) => option.kind === 'allow_always')?.optionId ?? null
  }
  return (
    (
      options.find((option) => option.kind === `${want}_once`) ??
      options.find((option) => option.kind.startsWith(want) && option.kind !== 'allow_always')
    )?.optionId ?? null
  )
}

// The command a shell request runs, or null for any other request. Codex titles its request with
// a summary and sends the command in rawInput; Claude sends an execute request titled with the
// command itself.
export function commandOf(request: AskedCall): string | null {
  if (request.toolCall && molyScriptTool(request.toolCall)) return null
  return (
    rawCommandOf(request.toolCall) ?? (request.toolCall?.kind === 'execute' ? request.title : null)
  )
}

function rawCommandOf(toolCall: PermissionRequest['toolCall']): string | null {
  const input = toolCall?.rawInput
  return typeof input === 'object' &&
    input !== null &&
    'command' in input &&
    typeof input.command === 'string'
    ? input.command
    : null
}

export function modelessAnswer(
  policy: PermissionPolicy,
  toolKind: string | null,
  insideWorktree: boolean | null,
  options: { optionId: string; kind: string }[]
): string | null {
  const allowed =
    policy === 'full' ||
    (policy === 'accept-edits' && toolKind === 'edit' && insideWorktree === true)
  return allowed ? pickOptionId(options, 'allow') : null
}

// The files a non-shell request is about, each once.
export function pathsOf(request: AskedCall): string[] {
  if (commandOf(request) !== null) return []
  return [...new Set((request.toolCall?.locations ?? []).map(({ path }) => path))]
}
