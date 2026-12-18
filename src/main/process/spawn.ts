import {
  execFile,
  execFileSync,
  spawn,
  type ChildProcess,
  type ChildProcessByStdio,
  type ChildProcessWithoutNullStreams,
  type ExecFileOptions,
  type ExecFileSyncOptions,
  type PromiseWithChild,
  type SpawnOptions,
  type SpawnOptionsWithoutStdio,
  type SpawnOptionsWithStdioTuple,
  type StdioNull,
  type StdioPipe
} from 'node:child_process'
import type { Readable, Writable } from 'node:stream'
import { promisify } from 'node:util'
import { platform } from '../platform'
import { startOptions } from './spawn-options'

export type { ChildProcess, ChildProcessByStdio }

type Stdio = StdioNull | StdioPipe
type Piped<T extends Stdio, S> = T extends StdioPipe ? S : null

/** child_process.spawn with this system's start options. */
export function spawnProcess<In extends Stdio, Out extends Stdio, Err extends Stdio>(
  command: string,
  args: readonly string[],
  options: SpawnOptionsWithStdioTuple<In, Out, Err>
): ChildProcessByStdio<Piped<In, Writable>, Piped<Out, Readable>, Piped<Err, Readable>>
export function spawnProcess(
  command: string,
  args: readonly string[],
  options?: SpawnOptionsWithoutStdio
): ChildProcessWithoutNullStreams
export function spawnProcess(
  command: string,
  args: readonly string[],
  options: SpawnOptions
): ChildProcess
export function spawnProcess(
  command: string,
  args: readonly string[],
  options?: SpawnOptions
): ChildProcess {
  return spawn(command, args, startOptions(options ?? {}, platform, process.env))
}

/**
 * spawnProcess for a program with a window of its own. On Windows the hidden start a console child gets would
 * also hide this program's first window; a windowed program has no console to hide.
 */
export function spawnWindowed(
  command: string,
  args: readonly string[],
  options: SpawnOptions
): ChildProcess {
  return spawn(command, args, {
    ...startOptions(options, platform, process.env),
    windowsHide: false
  })
}

/**
 * spawnProcess for a process that must outlive Moly, with no pipes. On macOS it leads its own process group.
 * On Windows a child that is not detached joins the job libuv ends together with Moly, even one ended in
 * Task Manager; detached, it has no console.
 */
export function spawnDetached(
  command: string,
  args: readonly string[],
  env: NodeJS.ProcessEnv
): ChildProcess {
  return spawn(command, args, {
    ...startOptions({ env }, platform, process.env),
    detached: true,
    stdio: 'ignore'
  })
}

interface RunResult<T> {
  stdout: T
  stderr: T
}

type RunOptions = Omit<ExecFileOptions, 'encoding'>

// Tests mock node:child_process underneath this module (some through util.promisify.custom on execFile),
// so every function calls straight into it.
const execFileAsync = promisify(execFile)

/**
 * execFile as a promise with text output. Rejects with Node's own error (code, killed, signal, stdout,
 * stderr) on a failed start, a non-zero exit, a timeout, a signal or maxBuffer. The promise carries `.child`.
 */
export function runFile(
  file: string,
  args: readonly string[],
  options?: RunOptions
): PromiseWithChild<RunResult<string>> {
  return execFileAsync(file, args, startOptions(options ?? {}, platform, process.env))
}

/** runFile with Buffer output, for bytes that are not text. */
export function runFileBytes(
  file: string,
  args: readonly string[],
  options?: RunOptions
): PromiseWithChild<RunResult<Buffer>> {
  return execFileAsync(file, args, {
    ...startOptions(options ?? {}, platform, process.env),
    encoding: 'buffer'
  })
}

/** execFileSync with text output; only for checks that cannot wait. */
export function runFileSync(
  file: string,
  args: readonly string[],
  options?: Omit<ExecFileSyncOptions, 'encoding'>
): string {
  return execFileSync(file, args, {
    ...startOptions(options ?? {}, platform, process.env),
    encoding: 'utf8'
  })
}
