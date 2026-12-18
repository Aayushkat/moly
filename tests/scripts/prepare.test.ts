import { execFile } from 'node:child_process'
import { writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { expect, it } from 'vitest'
import { fixtureGitEnv, runGit } from '../fixtures/git'
import { pathOf } from '../fixtures/platform'
import { tempRoot } from '../fixtures/skills'

const exec = promisify(execFile)
const PREPARE = resolve('scripts/prepare.mjs')

it.each(['.githooks', '/managed/hooks'])(
  'preserves configured hooks without writing git config: %s',
  async (hooksPath) => {
    const root = tempRoot('moly-prepare')
    const repo = join(root, 'repo')
    const env = fixtureGitEnv(root)
    await runGit(env, root, 'init', '-q', repo)
    await runGit(env, repo, 'config', 'core.hooksPath', hooksPath)
    await writeFile(join(repo, '.git', 'config.lock'), '')
    await exec(process.execPath, [PREPARE], { cwd: repo, env })
    expect(await runGit(env, repo, 'config', 'core.hooksPath')).toBe(hooksPath)
  }
)

it('does nothing in a source snapshot, which has no .git', async () => {
  const snapshot = tempRoot('moly-prepare')
  await writeFile(join(snapshot, 'package.json'), '{}')
  // No git on this PATH: a call to it would fail the script.
  const env = { PATH: pathOf(dirname(process.execPath)) }
  await expect(exec(process.execPath, [PREPARE], { cwd: snapshot, env })).resolves.toMatchObject({
    stderr: ''
  })
})

it.each([
  { form: 'a clone', init: (repo: string) => ['init', '-q', repo] },
  {
    form: 'a worktree, whose .git is a file',
    init: (repo: string) => ['init', '-q', `--separate-git-dir=${repo}-git`, repo]
  }
])('points git at the repository hooks in $form', async ({ init }) => {
  const root = tempRoot('moly-prepare')
  const repo = join(root, 'repo')
  const env = fixtureGitEnv(root)
  await runGit(env, root, ...init(repo))
  await exec(process.execPath, [PREPARE], { cwd: repo, env })
  expect(await runGit(env, repo, 'config', 'core.hooksPath')).toBe('.githooks')
})
