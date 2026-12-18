import { spawnProcess } from '../process/spawn'
import { t } from '../../renderer/src/strings/t'
import { cliArgv, type CliCommand } from '../agents/cli-command'
import { stopProcessTree } from '../process/stop-tree'

export const WINDOW_CLI_TIMEOUT_MS = 60_000

export async function runWindowCli(
  cli: CliCommand,
  args: string[],
  options: { cwd: string; env: NodeJS.ProcessEnv; signal: AbortSignal }
): Promise<void> {
  options.signal.throwIfAborted()
  const child = spawnProcess(...cliArgv(cli, args), {
    cwd: options.cwd,
    env: options.env,
    detached: true,
    stdio: 'ignore'
  })
  const done = Promise.withResolvers<void>()
  const fail = (): void => done.reject(new Error(t('limits.windowStartFailed')))
  const exited = (code: number | null): void => (code === 0 ? done.resolve() : fail())
  child.once('error', fail)
  child.once('exit', exited)
  options.signal.addEventListener('abort', fail, { once: true })
  const timer = setTimeout(fail, WINDOW_CLI_TIMEOUT_MS)
  try {
    await done.promise
  } finally {
    clearTimeout(timer)
    options.signal.removeEventListener('abort', fail)
    try {
      await stopProcessTree(child)
    } finally {
      child.removeListener('error', fail)
      child.removeListener('exit', exited)
    }
  }
}
