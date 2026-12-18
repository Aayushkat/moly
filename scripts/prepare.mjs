// @ts-check
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'

// .git is a folder in a clone and a file in a worktree; a source snapshot has neither and no hooks to set.
if (existsSync('.git'))
  execFileSync('git', ['config', 'core.hooksPath', '.githooks'], { stdio: 'inherit' })
