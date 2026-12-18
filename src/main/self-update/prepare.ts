import { runFile } from '../process/spawn'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { t } from '../../renderer/src/strings/t'
import { runSetup } from '../orchestrator/full-run'
import { runProjectTests, type TestRun } from '../orchestrator/project-tests'
import { inTemporaryWorktree } from '../temporary-worktree'
import { messageOf } from '../../shared/errors'
import { platform } from '../platform'
import type { UpdateStep } from '../../shared/orchestrator/state'
import type { Preparation } from './candidate'
import { APP_BUNDLE, APP_EXECUTABLE } from './app-bundle'

// Names the file the app writes once its window is shown, then quits; set only for a start check.
export const START_CHECK_ENV = 'MOLY_START_CHECK'
// Where the project's package:like script leaves the signed app.
const PACKAGED = join('dist', 'mac-arm64', APP_BUNDLE)
const START_CHECK_MS = 2 * 60_000

export interface UpdateJob {
  repoPath: string
  commit: string
  setupCommand: string | null
  env: NodeJS.ProcessEnv
  signal: AbortSignal
  into: string
}

// Packages the commit in a temporary copy, signed the way the running app is, puts the app into the
// folder `into` and starts it once to check it opens its window. A stop rejects with the signal's
// reason.
export function prepareUpdate(o: UpdateJob & { runningApp: string }): Promise<Preparation> {
  const copy = {
    ...o,
    prefix: 'moly-update-',
    failed: (reason: string) => t('orchestrator.update.worktreeFailed', { reason })
  }
  return inTemporaryWorktree(copy, async (worktree) => {
    const failed = (step: UpdateStep, output: string): Preparation => ({
      kind: 'failed',
      commit: o.commit,
      step,
      output
    })
    // No Git Bash is looked up: the updater runs on macOS only, and elsewhere setup fails saying it is missing.
    const setup = await runSetup({ ...o, worktree, shell: { platform, bash: null } })
    if (!setup.passed) return failed('setup', setup.output)
    // A Developer ID release is packaged with the same certificate, or not at all: the script's last
    // line then says what this Mac lacks, and becomes the detail shown on the board.
    const packaged = await runProjectTests(['npm', 'run', 'package:like', '--', o.runningApp], {
      cwd: worktree,
      env: o.env,
      signal: o.signal
    })
    // A run that never ends is most likely codesign waiting at a keychain prompt nobody saw.
    if (!packaged.passed && packaged.code === null)
      return failed('package', t('orchestrator.update.packageTimedOut'))
    if (!packaged.passed) return failed('package', packaged.output)
    const built = join(worktree, PACKAGED)
    if (!existsSync(built))
      return failed('package', t('orchestrator.update.noApp', { path: PACKAGED }))
    const app = join(o.into, APP_BUNDLE)
    try {
      // ditto keeps the bundle's symlinks and signature as the package script left them.
      await runFile('ditto', [built, app], { signal: o.signal })
    } catch (error) {
      if (o.signal.aborted) throw error
      throw new Error(t('orchestrator.update.copyFailed', { reason: messageOf(error) }), {
        cause: error
      })
    }
    const started = await startCheck(app, o.env, o.signal)
    return started.passed ? { kind: 'ready', commit: o.commit } : failed('start', started.output)
  })
}

// Starts the packaged app on a throwaway data folder and home, so it never reads or writes the
// author's state, accounts or keychain, and waits for it to say its window is shown. The test mode
// keeps secrets in a file in the data folder instead of the login keychain and shows the window
// unseen; Moly's own variables from the running app are dropped, so none points back at the
// author's folders.
async function startCheck(
  app: string,
  env: NodeJS.ProcessEnv,
  signal: AbortSignal
): Promise<TestRun> {
  const root = await mkdtemp(join(tmpdir(), 'moly-start-check-'))
  try {
    const home = join(root, 'home')
    const marker = join(root, 'window-shown')
    await mkdir(home)
    const kept = Object.entries(env).filter(([name]) => !name.startsWith('MOLY_'))
    const run = await runProjectTests([join(app, APP_EXECUTABLE)], {
      cwd: root,
      env: {
        ...Object.fromEntries(kept),
        HOME: home,
        MOLY_USER_DATA: join(root, 'user-data'),
        MOLY_TEST_HIDDEN: '1',
        [START_CHECK_ENV]: marker
      },
      signal,
      timeoutMs: START_CHECK_MS
    })
    if (existsSync(marker)) return { ...run, passed: true }
    if (run.code !== null) return { ...run, passed: false }
    const output = t('orchestrator.update.startTimedOut', { seconds: START_CHECK_MS / 1000 })
    return { ...run, passed: false, output }
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}
