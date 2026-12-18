// @ts-check
import { win32 } from 'node:path'
import { EXECUTABLE, UNPACKED_DIR } from './windows-bundle.mjs'

/** @typedef {'mac' | 'windows'} Platform */
/** @typedef {'unit' | 'e2e' | 'packaged'} Suite */
/** @typedef {{ label: string, file: string, args: string[], env: Record<string, string> }} Step */
/** @typedef {{ steps: Step[], report: string | null } | { refusal: string }} SuitePlan */

/** @type {readonly Suite[]} */
export const SUITES = ['unit', 'e2e', 'packaged']

export const RESULTS_DIR = 'test-results'
const PACKAGED_DIR_VAR = 'MOLY_PACKAGED_DIR'

const VITEST = 'node_modules/vitest/vitest.mjs'
const PLAYWRIGHT = 'node_modules/@playwright/test/cli.js'

/**
 * The absolute folder of the Windows app the packaged suite tests: MOLY_PACKAGED_DIR (the installed app),
 * else the unpacked build; a relative one is taken from `repo`, as the app starts elsewhere.
 * @param {string} repo
 * @param {NodeJS.ProcessEnv} env
 */
export function windowsPackagedRoot(repo, env) {
  return win32.resolve(repo, env[PACKAGED_DIR_VAR] || UNPACKED_DIR)
}

/**
 * What to do when the packaged app is not there.
 * @param {Platform} platform
 */
export function missingPackagedApp(platform) {
  return platform === 'mac'
    ? 'Packaged bundle missing. Run npm run e2e:packaged to build it afresh.'
    : `Packaged app missing. Set ${PACKAGED_DIR_VAR} to the folder that holds "${EXECUTABLE}", then run npm run suite:packaged.`
}

/**
 * Each step is Node running a tool's JavaScript entry, so neither system needs a shell or a .cmd.
 * @param {Suite} suite
 * @param {Platform} platform
 * @param {NodeJS.ProcessEnv} env npm_execpath is npm's own entry when the runner is started by npm
 * @param {string} node the Node executable
 * @param {string} repo the absolute checkout folder
 * @param {(path: string) => boolean} exists
 * @returns {SuitePlan}
 */
export function suitePlan(suite, platform, env, node, repo, exists) {
  /** @type {(label: string, entry: string, args: string[], stepEnv?: Record<string, string>) => Step} */
  const step = (label, entry, args, stepEnv = {}) => ({
    label,
    file: node,
    args: [entry, ...args],
    env: stepEnv
  })
  /** @type {(project: string) => { steps: Step[], report: string }} */
  const playwright = (project) => {
    const report = `${RESULTS_DIR}/${suite}.json`
    const args = [
      'test',
      `--project=${project}`,
      '--reporter=list,json',
      '--trace=retain-on-failure',
      `--output=${RESULTS_DIR}/${suite}-artifacts`
    ]
    return {
      steps: [step('playwright', PLAYWRIGHT, args, { PLAYWRIGHT_JSON_OUTPUT_NAME: report })],
      report
    }
  }
  if (suite === 'unit') {
    const report = `${RESULTS_DIR}/unit.json`
    // The tests folder alone: selfcheck/ needs real accounts.
    const args = ['run', 'tests', '--reporter=default', '--reporter=json', `--outputFile=${report}`]
    return { steps: [step('vitest', VITEST, args)], report }
  }
  if (suite === 'e2e' || platform === 'mac') {
    // npm's own entry runs the package.json scripts that build; npm sets it when it starts the runner.
    const npm = env['npm_execpath']
    if (!npm) return { refusal: `Run it as npm run suite:${suite}.` }
    if (suite === 'packaged')
      // The macOS script builds and signs the bundle and unregisters the test copy afterwards.
      return { steps: [step('npm run e2e:packaged', npm, ['run', 'e2e:packaged'])], report: null }
    const { steps, report } = playwright('development')
    return { steps: [step('npm run build', npm, ['run', 'build']), ...steps], report }
  }
  const root = windowsPackagedRoot(repo, env)
  if (!exists(win32.join(root, EXECUTABLE))) return { refusal: missingPackagedApp(platform) }
  return playwright('packaged')
}
