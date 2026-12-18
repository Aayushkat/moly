import { join, resolve } from 'node:path'

// Relative to the repository root, where vitest and Playwright run; free of vitest, so e2e loads it too.
const FAKE_POWERCFG = resolve('tests/fixtures/fake-powercfg.mjs')

/** The MOLY_TEST_LID value that gives a Moly started for a test a fake powercfg and lid backup in `dir`. */
export function fakeLidEnv(dir: string): string {
  return JSON.stringify({
    powercfg: [process.execPath, FAKE_POWERCFG, join(dir, 'powercfg.json')],
    backupFile: join(dir, 'lid-action-backup.json')
  })
}
