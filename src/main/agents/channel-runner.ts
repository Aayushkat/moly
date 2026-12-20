import { t } from '../../renderer/src/strings/t'
import { BoundedProcesses } from '../process/bounded-processes'
import { OutputTail } from '../process/output-tail'
import type { CliCommand } from './cli-command'

// npm or Homebrew fetch a CLI of a few hundred MB; a stalled download must still end.
export const UPDATE_DEADLINE_MS = 15 * 60_000
// npm view prints one line and brew info a few KB of JSON; the reason is read from stderr's last lines.
const OUTPUT_LIMIT_BYTES = 256 * 1024

/** How a channel command ended: its exit code and output, or why it has none. */
export type ChannelRun = { code: number; stdout: string; stderr: string } | { reason: string }

export interface ChannelRunner {
  run(cli: CliCommand, args: string[], env: NodeJS.ProcessEnv): Promise<ChannelRun>
  dispose(): Promise<void>
}

/** Runs install-channel commands, each stopped with what it started at UPDATE_DEADLINE_MS or on dispose. */
export function processChannelRunner(): ChannelRunner {
  const processes = new BoundedProcesses()
  return {
    async run(cli, args, env) {
      const stdout = new OutputTail(OUTPUT_LIMIT_BYTES)
      const stderr = new OutputTail(OUTPUT_LIMIT_BYTES)
      const end = await processes.run(cli, args, {
        env,
        deadlineMs: UPDATE_DEADLINE_MS,
        onStdout: (chunk) => stdout.push(chunk),
        onStderr: (chunk) => stderr.push(chunk)
      })
      switch (end.kind) {
        case 'exit':
          return { code: end.code, stdout: stdout.text(), stderr: stderr.text() }
        case 'error':
          return { reason: end.message }
        case 'killed':
          return { reason: t('cliUpdate.stopped') }
        case 'deadline':
          // A process that would not stop is still held, so quitting tries again; the reason stays the deadline.
          if (end.stopError !== null)
            console.error('Stopping a timed-out CLI update failed', end.stopError)
          return { reason: t('cliUpdate.timedOut') }
      }
    },
    dispose: () => processes.dispose()
  }
}
