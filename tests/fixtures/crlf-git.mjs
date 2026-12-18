// Git whose output ends every line in \r\n, as tools on Windows may: the real git, found on PATH after
// the first entry (this fake's own folder), with each \n of its output turned into \r\n.
import { spawnSync } from 'node:child_process'
import { delimiter } from 'node:path'

const PATH = (process.env.PATH ?? '').split(delimiter).slice(1).join(delimiter)
const git = spawnSync('git', process.argv.slice(2), {
  env: { ...process.env, PATH },
  stdio: ['inherit', 'pipe', 'inherit'],
  maxBuffer: 256 * 1024 * 1024
})
process.stdout.write(git.stdout.toString('latin1').replaceAll('\n', '\r\n'), 'latin1')
process.exitCode = git.status ?? 1
