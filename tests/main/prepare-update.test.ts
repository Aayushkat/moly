import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { APP_BUNDLE } from '../../src/main/self-update/app-bundle'
import { prepareUpdate } from '../../src/main/self-update/prepare'
import { onMac } from '../fixtures/platform'

const git = (cwd: string, ...args: string[]): string =>
  execFileSync('git', args, { cwd, encoding: 'utf8' }).trim()

// The package script leaves a stand-in for the app: it records what it was started with, then
// does what FAKE_APP says.
const MAKE_APP = `
const { mkdirSync, writeFileSync } = require('node:fs')
const dir = 'dist/mac-arm64/${APP_BUNDLE}/Contents/MacOS'
mkdirSync(dir, { recursive: true })
writeFileSync(dir + '/Moly Lab', [
  '#!/bin/sh',
  'echo "$HOME|$MOLY_USER_DATA|$MOLY_TEST_HIDDEN|$MOLY_ACCOUNTS_ROOT" > "$FAKE_APP_LOG"',
  '[ "$FAKE_APP" = crash ] && { echo "crashed on start"; exit 1; }',
  ': > "$MOLY_START_CHECK"'
].join('\\n'), { mode: 0o755 })
`

let dir: string
let repo: string
let into: string

function commit(packageScript: string): string {
  writeFileSync(join(repo, 'make-app.js'), MAKE_APP)
  writeFileSync(
    join(repo, 'package.json'),
    JSON.stringify({ name: 'fake', scripts: { package: packageScript } })
  )
  git(repo, 'add', '-A')
  git(repo, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'c')
  return git(repo, 'rev-parse', 'HEAD')
}

const prepare = (sha: string, env: NodeJS.ProcessEnv = {}): ReturnType<typeof prepareUpdate> =>
  prepareUpdate({
    repoPath: repo,
    commit: sha,
    setupCommand: 'echo set up',
    env: {
      ...process.env,
      MOLY_ACCOUNTS_ROOT: '/author/accounts',
      FAKE_APP_LOG: join(dir, 'started'),
      ...env
    },
    signal: new AbortController().signal,
    into
  })
const copies = (): number => git(repo, 'worktree', 'list').split('\n').length

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'prepare-update-test-'))
  repo = join(dir, 'repo')
  into = join(dir, 'into')
  mkdirSync(repo)
  mkdirSync(into)
  git(repo, 'init', '-q')
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

it.runIf(onMac)(
  'packages the commit, keeps the app and checks it opens on throwaway folders',
  async () => {
    const sha = commit('node make-app.js')
    expect(await prepare(sha)).toEqual({ kind: 'ready', commit: sha })
    expect(existsSync(join(into, APP_BUNDLE, 'Contents', 'MacOS', 'Moly Lab'))).toBe(true)
    const [home, userData, hidden, accounts] = readFileSync(join(dir, 'started'), 'utf8')
      .trim()
      .split('|')
    expect(home).toMatch(/moly-start-check-.*\/home$/)
    expect(userData).toMatch(/moly-start-check-.*\/user-data$/)
    expect(hidden).toBe('1')
    expect(accounts).toBe('')
    expect(existsSync(home)).toBe(false)
    expect(copies()).toBe(1)
  }
)

it.runIf(onMac)('names the step that failed with its output, and removes the copy', async () => {
  const sha = commit('echo signing broke && exit 1')
  const result = await prepare(sha)
  expect(result).toMatchObject({ kind: 'failed', commit: sha, step: 'package' })
  expect(result.kind === 'failed' ? result.output : '').toContain('signing broke')
  expect(existsSync(join(into, APP_BUNDLE))).toBe(false)
  expect(copies()).toBe(1)
})

it.runIf(onMac)('fails the start check of an app that exits before its window shows', async () => {
  const sha = commit('node make-app.js')
  const result = await prepare(sha, { FAKE_APP: 'crash' })
  expect(result).toMatchObject({ kind: 'failed', step: 'start' })
  expect(result.kind === 'failed' ? result.output : '').toContain('crashed on start')
})

it.runIf(onMac)('fails setup with its output before packaging', async () => {
  const sha = commit('node make-app.js')
  const result = await prepareUpdate({
    repoPath: repo,
    commit: sha,
    setupCommand: 'echo no registry && exit 1',
    env: process.env,
    signal: new AbortController().signal,
    into
  })
  expect(result).toMatchObject({ kind: 'failed', step: 'setup' })
  expect(result.kind === 'failed' ? result.output : '').toContain('no registry')
})
