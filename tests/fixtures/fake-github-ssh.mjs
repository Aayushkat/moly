// Stands in for ssh to github.com: runs the git command it is given on the bare repositories under
// the folder named first, so pushes and fetches never leave this machine. Set ssh.variant to simple.
// Started as `node fake-github-ssh.mjs <root> [ssh options] <host> <command>`; no shell on either system.
import { spawnSync } from 'node:child_process'
import { realpathSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

/**
 * The git argv for the remote command git hands ssh: `git-upload-pack 'o/r.git'` → ['upload-pack', 'o/r.git'].
 * @param {string} command
 */
export function gitArgv(command) {
  const match = /^git-([a-z-]+) (.+)$/s.exec(command)
  if (match === null) throw new Error(`fake-github-ssh: unexpected command ${command}`)
  return [match[1], unquote(match[2])]
}

// Git quotes the path for sh: inside '…', and a ' or ! outside the quotes as \' or \!.
/** @param {string} quoted */
function unquote(quoted) {
  let value = ''
  let inside = false
  for (let index = 0; index < quoted.length; index += 1) {
    const char = quoted[index]
    if (char === "'") inside = !inside
    else if (!inside && char === '\\') value += quoted[(index += 1)] ?? ''
    else value += char
  }
  if (inside) throw new Error(`fake-github-ssh: unterminated quote in ${quoted}`)
  return value
}

/**
 * @param {string[]} argv
 * @param {(command: string, args: string[], options: { cwd: string, stdio: 'inherit' }) => { status: number | null }} spawn
 */
export function run(argv, spawn = spawnSync) {
  const [root, ...rest] = argv
  const command = rest.at(-1)
  if (root === undefined || command === undefined)
    throw new Error('fake-github-ssh: <root> … <command>')
  return spawn('git', gitArgv(command), { cwd: root, stdio: 'inherit' }).status ?? 1
}

if (
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href
)
  process.exit(run(process.argv.slice(2)))
