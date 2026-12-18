import { mkdir } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { writeAtomically } from './atomic-write'
import { paths } from './paths'

function includes(files: string[]): string {
  const quoted = (path: string): string => `"${path.replace(/["\\]/g, '\\$&')}"`
  return files.map((path) => `[include]\n\tpath = ${quoted(path)}\n`).join('')
}

// With HOME moved, git would find no global config: signing, excludes, LFS filters and insteadOf
// keep matching a Claude session's through the shell's choice or a managed file that includes
// both real ones in git's own order, so ~/.gitconfig outranks the XDG file.
export async function realGitConfigGlobal(
  baseEnv: NodeJS.ProcessEnv,
  exists: (path: string) => boolean
): Promise<string | undefined> {
  if (baseEnv.GIT_CONFIG_GLOBAL) return baseEnv.GIT_CONFIG_GLOBAL
  const realHome = paths.realHome()
  const xdgConfig = baseEnv.XDG_CONFIG_HOME || join(realHome, '.config')
  const found = [join(xdgConfig, 'git', 'config'), join(realHome, '.gitconfig')].filter(exists)
  if (found.length === 0) return undefined
  const file = paths.managedGitConfig()
  await mkdir(dirname(file), { recursive: true, mode: 0o700 })
  await writeAtomically(file, includes(found))
  return file
}
