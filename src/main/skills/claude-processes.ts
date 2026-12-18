import { runFile } from '../process/spawn'
import { splitLines } from '../../shared/lines'
import type { Platform } from '../../shared/platform'
import { readProcessTable, type ProcessTable } from '../process/process-table'

// Claude Code's versions folder, its npm CLI or the agent SDK's bundled CLI.
const CLAUDE_INSTALL = String.raw`\/claude\/versions\/|@anthropic-ai\/claude-(code|agent-sdk)\/`
// The Claude Code binary, or a Claude install a command line names.
const CLAUDE = new RegExp(String.raw`(^|\/)claude(\s|$)|` + CLAUDE_INSTALL)
// CLAUDE for a Windows command line already turned to forward slashes and lower case: the binary may end
// in .exe, and a path with spaces is quoted.
const WINDOWS_CLAUDE = new RegExp(String.raw`(^|[/"])claude(\.exe)?(["\s]|$)|` + CLAUDE_INSTALL)

// ps prints elapsed time as [[dd-]hh:]mm:ss.
function elapsedMs(text: string): number | null {
  const match = /^(?:(\d+)-)?(?:(\d+):)?(\d+):(\d+)$/.exec(text)
  if (!match) return null
  const [, days = '0', hours = '0', minutes, seconds] = match
  return (
    (((Number(days) * 24 + Number(hours)) * 60 + Number(minutes)) * 60 + Number(seconds)) * 1000
  )
}

// When each running Claude process started, from `ps -A -o etime=,command=` output.
export function claudeStarts(output: string, now: number): number[] {
  return splitLines(output).flatMap((line) => {
    const [, etime, command] = /^\s*(\S+)\s+(.*)$/.exec(line) ?? []
    const elapsed = etime === undefined ? null : elapsedMs(etime)
    return elapsed !== null && CLAUDE.test(command) ? [now - elapsed] : []
  })
}

/** When each running Claude process started, from the Windows process table. */
export function claudeStartsIn(table: ProcessTable): number[] {
  return [...table.rows.values()].flatMap(({ commandLine, startedAt }) =>
    commandLine !== null && WINDOWS_CLAUDE.test(commandLine.replaceAll('\\', '/').toLowerCase())
      ? [startedAt]
      : []
  )
}

export async function runningClaudeStarts(
  on: Platform,
  read: () => Promise<ProcessTable> = readProcessTable
): Promise<number[]> {
  if (on === 'windows') return claudeStartsIn(await read())
  const { stdout } = await runFile('ps', ['-A', '-o', 'etime=,command='])
  return claudeStarts(stdout, Date.now())
}
