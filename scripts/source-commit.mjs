// @ts-check
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

/**
 * The commit the sources in `root` come from: a source snapshot, which has no .git, names it in
 * SOURCE_COMMIT; a checkout asks git.
 * @param {string} root
 */
export function sourceCommit(root) {
  const file = join(root, 'SOURCE_COMMIT')
  if (existsSync(file)) return readFileSync(file, 'utf8').trim()
  return execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim()
}
