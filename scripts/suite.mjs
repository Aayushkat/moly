// @ts-check
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { arch, homedir, release, version } from 'node:os'
import { join } from 'node:path'
import { sourceCommit } from './source-commit.mjs'
import { RESULTS_DIR, SUITES, suitePlan } from './suite-plan.mjs'
import { summarise } from './suite-report.mjs'

const suite = SUITES.find((name) => name === process.argv[2])
if (suite === undefined) {
  console.error(`Usage: node scripts/suite.mjs <${SUITES.join('|')}>`)
  process.exit(2)
}
const platform = process.platform === 'win32' ? 'windows' : 'mac'
const plan = suitePlan(suite, platform, process.env, process.execPath, process.cwd(), existsSync)
if ('refusal' in plan) {
  console.error(plan.refusal)
  process.exit(2)
}

mkdirSync(RESULTS_DIR, { recursive: true })
// A report left by an earlier run must not stand in for this one.
if (plan.report !== null) rmSync(plan.report, { force: true })
let exitCode = 0
/** @type {string | null} */
let failedStep = null
for (const step of plan.steps) {
  console.log(`\n> ${step.label}`)
  const result = spawnSync(step.file, step.args, {
    stdio: 'inherit',
    env: { ...process.env, ...step.env }
  })
  if (result.error) console.error(`${step.label} did not start: ${result.error.message}`)
  exitCode = result.status ?? 1
  if (exitCode !== 0) {
    failedStep = step.label
    break
  }
}

const results = join(RESULTS_DIR, `${suite}.txt`)
const facts = {
  commit: attempt(() => sourceCommit('.')),
  date: new Date().toISOString(),
  os: `${version()} (${release()})`,
  arch: arch(),
  node: process.version,
  git: attempt(() => execFileSync('git', ['--version'], { encoding: 'utf8' }).trim()),
  locale: Intl.DateTimeFormat().resolvedOptions().locale
}
writeFileSync(
  results,
  summarise(
    suite,
    facts,
    readReport(plan.report),
    { exitCode, failedStep },
    {
      home: homedir(),
      platform
    }
  )
)
console.log(`\nResults: ${results}`)
process.exit(exitCode)

/** @param {string | null} file */
function readReport(file) {
  if (file === null || !existsSync(file)) return null
  try {
    return JSON.parse(readFileSync(file, 'utf8'))
  } catch (error) {
    console.error(`${file} is not JSON: ${error instanceof Error ? error.message : error}`)
    return null
  }
}

/** @param {() => string} read */
function attempt(read) {
  try {
    return read()
  } catch (error) {
    return `unknown (${error instanceof Error ? error.message : error})`
  }
}
