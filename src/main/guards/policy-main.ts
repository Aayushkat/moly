import { homedir } from 'node:os'
import { tEnglish } from '../../renderer/src/strings/english'
import { messageOf } from '../../shared/errors'
import { diskFiles } from '../agents/find-cli'
import { platform } from '../platform'
import { spawnProcess } from '../process/spawn'
import { isGuardName, type GuardName } from './decide'
import { planText, runPlan, type Plan } from './launcher-sh'
import { resolveRun, runGuarded, type LookupDeps } from './run-real'

// Run by Moly's executable in Node mode from a guard launcher:
//   plan <guard name> <launchers' real folder> <caller arguments…>   (sh launchers)
//   run  <guard name> <launchers' folder> <caller arguments…>        (Windows .cmd launchers)
// `plan` prints the plan on stdout and exits 0 once it has one; anything else makes the launcher
// refuse. `run` starts the real program itself and exits with its code. Messages go to stderr; the
// caller's arguments are never echoed.

const lookup: LookupDeps = { platform, realHome: homedir(), files: diskFiles }

function report(message: string): void {
  process.stderr.write(`${message}\n`)
}

async function plan(name: GuardName, ownDir: string, args: readonly string[]): Promise<Plan> {
  const run = await resolveRun(name, ownDir, args, { ...lookup, env: process.env })
  if ('message' in run) {
    report(run.message)
    return { verdict: 'refuse', code: run.code }
  }
  const planned = runPlan(run.program, run.insert)
  if (planned === null) {
    report(tEnglish('isolation.guardUnavailable'))
    return { verdict: 'refuse', code: 1 }
  }
  return planned
}

async function main(): Promise<void> {
  const [mode, name, ownDir, ...args] = process.argv.slice(2)
  if ((mode !== 'run' && mode !== 'plan') || !isGuardName(name) || ownDir === undefined) {
    process.exitCode = 1
    return
  }
  if (mode === 'run') {
    process.exitCode = await runGuarded(name, ownDir, args, {
      ...lookup,
      env: process.env,
      spawn: spawnProcess,
      report
    })
    return
  }
  let text = planText(await plan(name, ownDir, args))
  if (text === null) {
    report(tEnglish('isolation.lineBreak', { name }))
    text = planText({ verdict: 'refuse', code: 1 })
  }
  process.stdout.write(text ?? '')
}

void main().catch((error: unknown) => {
  report(tEnglish('isolation.guardFailed', { message: messageOf(error) }))
  process.exitCode = 1
})
