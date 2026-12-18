import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { sourceCommit } from '../../scripts/source-commit.mjs'
import { fixtureGitEnv, runGit } from '../fixtures/git'
import { tempRoot } from '../fixtures/skills'

it('reads the commit a source snapshot names, without git', async () => {
  // A temp folder is outside any repository, so a git call here would throw.
  const snapshot = tempRoot('moly-source-commit')
  await writeFile(join(snapshot, 'SOURCE_COMMIT'), '0123abcd\n')
  expect(sourceCommit(snapshot)).toBe('0123abcd')
})

it('asks git in a checkout', async () => {
  const root = tempRoot('moly-source-commit')
  const repo = join(root, 'repo')
  const env = fixtureGitEnv(root)
  await runGit(env, root, 'init', '-q', repo)
  await runGit(env, repo, 'commit', '-q', '--allow-empty', '-m', 'Fixture')
  expect(sourceCommit(repo)).toBe(await runGit(env, repo, 'rev-parse', 'HEAD'))
})
