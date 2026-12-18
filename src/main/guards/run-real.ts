import { constants } from 'node:os'
import { tEnglish } from '../../renderer/src/strings/english'
import { messageOf } from '../../shared/errors'
import type { Platform } from '../../shared/platform'
import type { CliCommand } from '../agents/cli-command'
import { findCli, type FindCliDeps } from '../agents/find-cli'
import { normaliseEnvNames } from '../env/env-names'
import type { ChildProcess } from '../process/spawn'
import { CODEX_WRAPPER_DROPS, decide, type GuardName, type Insert, type Program } from './decide'
import { envValue, type GuardEnv, type Refusal } from './guard-env'
import { findReal } from './real-program'

/** The slice of spawnProcess the run mode uses. */
export type SpawnFn = (
  command: string,
  args: readonly string[],
  options: { env: Record<string, string>; stdio: 'inherit' }
) => ChildProcess

// What a .cmd launcher sets for the policy alone (launcher-cmd.ts): its own folder, and the caller's
// NODE_OPTIONS parked while the policy runs.
const OWN_DIR_VARIABLE = 'MOLY_GUARD_DIR'
const NODE_OPTIONS_HOLDER = 'MOLY_GUARD_NODE_OPTIONS'
const EXECUTABLE_ARGS = 'MOLY_CODEX_EXECUTABLE_ARGS'

/**
 * The real program's env: the launcher's own variables and the `drop` names gone, the caller's
 * NODE_OPTIONS back. Every other variable stays, so the MOLY_* session markers reach nested CLIs.
 */
export function childEnv(env: GuardEnv, drop: readonly string[]): Record<string, string> {
  const removed = new Set([
    'ELECTRON_RUN_AS_NODE',
    OWN_DIR_VARIABLE,
    NODE_OPTIONS_HOLDER,
    'NODE_OPTIONS',
    ...drop
  ])
  const kept = Object.entries(env).filter(
    (entry): entry is [string, string] => entry[1] !== undefined && !removed.has(entry[0])
  )
  const nodeOptions = envValue(env, NODE_OPTIONS_HOLDER)
  return {
    ...Object.fromEntries(kept),
    ...(nodeOptions === '' ? {} : { NODE_OPTIONS: nodeOptions })
  }
}

// The leading arguments of an npm-installed codex (node.exe + script), as the adapter wrote them.
function executableArgs(env: GuardEnv): string[] {
  const text = envValue(env, EXECUTABLE_ARGS)
  if (text === '') return []
  const parsed: unknown = JSON.parse(text)
  if (!Array.isArray(parsed) || !parsed.every((arg) => typeof arg === 'string'))
    throw new Error(tEnglish('isolation.variableInvalid', { name: EXECUTABLE_ARGS }))
  return parsed
}

export interface LookupDeps {
  platform: Platform
  realHome: string
  files: Pick<FindCliDeps, 'isFile' | 'readText'>
}

/**
 * The program a run decision names, as an executable plus leading arguments, or the refusal when
 * PATH has none or only a launcher Moly will not run. `ownDir` (the launchers' folder) is skipped.
 */
export async function realProgram(
  program: Program,
  ownDir: string,
  env: NodeJS.ProcessEnv,
  deps: LookupDeps
): Promise<CliCommand | Refusal> {
  if ('path' in program) return { command: program.path, args: executableArgs(env) }
  const pathValue = envValue(env, 'PATH')
  const notFound: Refusal = {
    code: 127,
    message: tEnglish('errors.notFoundOnPath', { bin: program.find })
  }
  if (deps.platform === 'mac') {
    const path = findReal(program.find, pathValue, ownDir)
    return path === null ? notFound : { command: path, args: [] }
  }
  try {
    const found = await findCli(program.find, pathValue, {
      platform: deps.platform,
      env,
      realHome: deps.realHome,
      skipFolder: ownDir,
      ...deps.files
    })
    return found ?? notFound
  } catch (error) {
    return { code: 127, message: messageOf(error) }
  }
}

const IGNORED_SIGNALS = ['SIGINT', 'SIGBREAK'] as const

/**
 * Starts the real program with the console's stdio and resolves with its exit code, or 128 + the
 * signal number when a signal ended it, as a shell reports it. Ctrl-C reaches the child through the
 * console, so this process ignores it and waits. Rejects with the start error.
 */
export function runReal(
  program: CliCommand,
  args: readonly string[],
  env: Record<string, string>,
  spawn: SpawnFn
): Promise<number> {
  const ignore = (): void => {}
  for (const signal of IGNORED_SIGNALS) process.on(signal, ignore)
  const stopIgnoring = (): void => {
    for (const signal of IGNORED_SIGNALS) process.off(signal, ignore)
  }
  return new Promise<number>((resolve, reject) => {
    const child = spawn(program.command, [...program.args, ...args], { env, stdio: 'inherit' })
    child.once('error', reject)
    child.once('exit', (code, signal) =>
      resolve(code ?? 128 + (signal === null ? 0 : constants.signals[signal]))
    )
  }).finally(stopIgnoring)
}

export interface ResolveDeps extends LookupDeps {
  env: NodeJS.ProcessEnv
}

export interface ResolvedRun {
  program: CliCommand
  insert: Insert
  /** The env with one spelling per name. */
  env: NodeJS.ProcessEnv
}

/** What both modes share: the verdict on one call and the real program it runs, or the refusal. */
export async function resolveRun(
  name: GuardName,
  ownDir: string,
  args: readonly string[],
  deps: ResolveDeps
): Promise<ResolvedRun | Refusal> {
  const env = normaliseEnvNames(deps.env, deps.platform)
  const decision = decide(name, args, env, deps.platform)
  if (decision.verdict === 'refuse') return decision
  const program = await realProgram(decision.program, ownDir, env, deps)
  if ('message' in program) return program
  return { program, insert: decision.insert, env }
}

export interface RunDeps extends ResolveDeps {
  spawn: SpawnFn
  /** One message line for the caller's stderr. */
  report: (message: string) => void
}

/**
 * The policy's `run` mode: checks one call and, when allowed, runs the real program with the caller's
 * arguments as an array and returns its exit code. Never reports the caller's arguments.
 */
export async function runGuarded(
  name: GuardName,
  ownDir: string,
  args: readonly string[],
  deps: RunDeps
): Promise<number> {
  try {
    const run = await resolveRun(name, ownDir, args, deps)
    if ('message' in run) {
      deps.report(run.message)
      return run.code
    }
    const { at, args: added } = run.insert
    const drop = name === 'codex-wrapper' ? [...CODEX_WRAPPER_DROPS, EXECUTABLE_ARGS] : []
    return await runReal(
      run.program,
      [...args.slice(0, at), ...added, ...args.slice(at)],
      childEnv(run.env, drop),
      deps.spawn
    )
  } catch (error) {
    deps.report(tEnglish('isolation.guardFailed', { message: messageOf(error) }))
    return 1
  }
}
