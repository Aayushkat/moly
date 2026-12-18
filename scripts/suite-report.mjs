// @ts-check

/** @typedef {import('./suite-plan.mjs').Suite} Suite */
/** @typedef {import('./suite-plan.mjs').Platform} Platform */
/**
 * @typedef {object} HostFacts
 * @property {string} commit
 * @property {string} date
 * @property {string} os
 * @property {string} arch
 * @property {string} node
 * @property {string} git
 * @property {string} locale
 */
/** @typedef {{ exitCode: number, failedStep: string | null }} SuiteRun */

const ERROR_LINES = 30

/**
 * The results file: who ran what where, the totals, and each failed test with the start of its error.
 * The runner adds no environment of its own; the failure text is what the tests printed, with the user's
 * home folder shown as ~.
 * @param {Suite} suite
 * @param {HostFacts} facts
 * @param {unknown} report the parsed Vitest or Playwright JSON report, or null when there is none
 * @param {SuiteRun} run
 * @param {{ home: string, platform: Platform }} host
 */
export function summarise(suite, facts, report, run, host) {
  const home = homePattern(host.home, host.platform)
  const outcome = reportOutcome(report)
  const lines = [
    `Suite: ${suite}`,
    `Commit: ${facts.commit}`,
    `Date: ${facts.date}`,
    `OS: ${facts.os}`,
    `Architecture: ${facts.arch}`,
    `Node: ${facts.node}`,
    `Git: ${facts.git}`,
    `Locale: ${facts.locale}`,
    `Exit code: ${run.exitCode}`
  ]
  if (run.failedStep !== null) lines.push(`Stopped at: ${run.failedStep}`)
  if (outcome === null) {
    lines.push('Totals: not recorded, no JSON report was written')
    return `${lines.join('\n')}\n`
  }
  const { totals, failures } = outcome
  lines.push(
    `Passed: ${totals.passed}`,
    // A file that does not load and an error outside any test count as failures too.
    `Failed: ${failures.length}`,
    `Skipped: ${totals.skipped}`,
    `Duration: ${(totals.durationMs / 1000).toFixed(1)} s`
  )
  if (failures.length > 0) {
    lines.push('', 'Failed tests:')
    for (const failure of failures) {
      const error = stripColours(failure.error).split('\n').slice(0, ERROR_LINES)
      const block = [`${failure.file} › ${failure.title}`, ...error.map((line) => `    ${line}`)]
      lines.push('', ...block.map((line) => line.replace(home, '~')))
    }
  }
  return `${lines.join('\n')}\n`
}

/** @typedef {{ passed: number, skipped: number, durationMs: number }} Totals */
/** @typedef {{ file: string, title: string, error: string }} Failure */

/**
 * @param {unknown} report
 * @returns {{ totals: Totals, failures: Failure[] } | null}
 */
function reportOutcome(report) {
  if (!isRecord(report)) return null
  if (Array.isArray(report['testResults'])) return vitestOutcome(report)
  if (isRecord(report['stats']) && Array.isArray(report['suites'])) return playwrightOutcome(report)
  return null
}

/**
 * Vitest's json reporter writes Jest's aggregated result shape.
 * @param {Record<string, unknown>} report
 */
function vitestOutcome(report) {
  /** @type {Failure[]} */
  const failures = []
  let end = numberOf(report['startTime'])
  for (const file of records(report['testResults'])) {
    const name = stringOf(file['name'])
    end = Math.max(end, numberOf(file['endTime']))
    const failed = records(file['assertionResults']).filter((test) => test['status'] === 'failed')
    for (const test of failed) {
      const messages = arrayOf(test['failureMessages']).filter((m) => typeof m === 'string')
      failures.push({ file: name, title: stringOf(test['fullName']), error: messages.join('\n') })
    }
    // A file that fails to load has no tests, only its message.
    if (failed.length === 0 && file['status'] === 'failed')
      failures.push({ file: name, title: '(file)', error: stringOf(file['message']) })
  }
  return {
    totals: {
      passed: numberOf(report['numPassedTests']),
      skipped: numberOf(report['numPendingTests']) + numberOf(report['numTodoTests']),
      durationMs: end - numberOf(report['startTime'])
    },
    failures
  }
}

/**
 * @param {Record<string, unknown>} report
 * @returns {{ totals: Totals, failures: Failure[] }}
 */
function playwrightOutcome(report) {
  const stats = /** @type {Record<string, unknown>} */ (report['stats'])
  /** @type {Failure[]} */
  const failures = records(report['errors']).map((error) => ({
    file: '(run)',
    title: '(outside any test)',
    error: stringOf(error['message'])
  }))
  /** @param {Record<string, unknown>} suite @param {string[]} titles */
  const walk = (suite, titles) => {
    for (const spec of records(suite['specs'])) {
      const title = [...titles, stringOf(spec['title'])].join(' › ')
      for (const test of records(spec['tests'])) {
        if (test['status'] !== 'unexpected') continue
        const last = records(test['results']).at(-1)
        const error = last === undefined ? undefined : records(last['errors'])[0]
        failures.push({
          file: stringOf(spec['file']),
          title,
          error: stringOf(error?.['message'])
        })
      }
    }
    for (const child of records(suite['suites'])) walk(child, [...titles, stringOf(child['title'])])
  }
  // A file's top suite is titled with the file name, which each failure already names.
  for (const file of records(report['suites'])) walk(file, [])
  return {
    totals: {
      passed: numberOf(stats['expected']) + numberOf(stats['flaky']),
      skipped: numberOf(stats['skipped']),
      durationMs: numberOf(stats['duration'])
    },
    failures
  }
}

/**
 * The home folder as a whole path segment; on Windows in any case and with either separator, as
 * error text spells it both ways.
 * @param {string} home
 * @param {Platform} platform
 */
export function homePattern(home, platform) {
  const escape = (/** @type {string} */ text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const separators = platform === 'windows' ? /[\\/]+/ : /\/+/
  const source = home
    .split(separators)
    .map(escape)
    .join(platform === 'windows' ? '[\\\\/]' : '/')
  // Never inside a longer folder name, such as a sibling Dev2.
  const end = String.raw`(?![\p{L}\p{N}_-])`
  return new RegExp(source + end, platform === 'windows' ? 'giu' : 'gu')
}

/** @param {string} text */
function stripColours(text) {
  // eslint-disable-next-line no-control-regex
  return text.replace(/\u001b\[[0-9;]*m/g, '')
}

/**
 * @param {unknown} value
 * @returns {value is Record<string, unknown>}
 */
function isRecord(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** @param {unknown} value @returns {unknown[]} */
function arrayOf(value) {
  return Array.isArray(value) ? value : []
}

/** @param {unknown} value */
function records(value) {
  return arrayOf(value).filter(isRecord)
}

/** @param {unknown} value */
function numberOf(value) {
  return typeof value === 'number' ? value : 0
}

/** @param {unknown} value */
function stringOf(value) {
  return typeof value === 'string' ? value : ''
}
