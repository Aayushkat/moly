import { win32 } from 'node:path'
import { t } from '../renderer/src/strings/t'
import { isWithin, samePath } from '../shared/path-rules'
import { findCli, type FindCliDeps } from './agents/find-cli'

export interface GitBash {
  root: string
  bash: string
  git: string
}

// Folders Git for Windows keeps git.exe in, below its root; the deepest first.
const GIT_EXE_FOLDERS = [['mingw64', 'bin'], ['cmd'], ['bin']]
const INSTALL_FOLDERS: [string, string[]][] = [
  ['PROGRAMFILES', ['Git']],
  ['PROGRAMW6432', ['Git']],
  ['PROGRAMFILES(X86)', ['Git']],
  ['LOCALAPPDATA', ['Programs', 'Git']]
]

/** Folders that may be a Git for Windows root, most likely first, without repeats. */
export function gitBashRoots(input: {
  gitExe: string | null
  env: NodeJS.ProcessEnv
  pathValue: string
}): string[] {
  const roots = [
    ...(input.gitExe === null ? [] : [rootOfGitExe(input.gitExe)]),
    ...INSTALL_FOLDERS.map(([name, below]) => {
      const base = input.env[name]
      return base ? win32.join(base, ...below) : null
    }),
    ...input.pathValue
      .split(win32.delimiter)
      .filter((folder) => ['cmd', 'bin'].includes(win32.basename(folder).toLowerCase()))
      .map((folder) => win32.dirname(folder))
  ].filter((root): root is string => root !== null && win32.isAbsolute(root))
  return roots.filter(
    (root, index) => roots.findIndex((other) => samePath(other, root, 'windows')) === index
  )
}

function rootOfGitExe(gitExe: string): string | null {
  const folder = win32.dirname(gitExe)
  const key = win32.normalize(folder).toLowerCase()
  const below = GIT_EXE_FOLDERS.find((segments) => key.endsWith(`\\${segments.join('\\')}`))
  return below ? win32.resolve(folder, ...below.map(() => '..')) : null
}

/** A Git for Windows root by its contents. Anything under the Windows folder, where WSL's bash.exe lives, is refused. */
export async function acceptGitRoot(
  root: string,
  env: NodeJS.ProcessEnv,
  isFile: FindCliDeps['isFile']
): Promise<GitBash | null> {
  const systemRoot = env['SYSTEMROOT']
  if (systemRoot && isWithin(root, systemRoot, 'windows')) return null
  const bash = win32.join(root, 'bin', 'bash.exe')
  const git = win32.join(root, 'cmd', 'git.exe')
  for (const file of [bash, win32.join(root, 'usr', 'bin', 'bash.exe'), git]) {
    if (!(await isFile(file))) return null
  }
  return { root, bash, git }
}

// Not cached: a Git uninstalled while Moly runs is reported on the next use.
export async function findGitBash(pathValue: string, deps: FindCliDeps): Promise<GitBash | null> {
  // Asked for by its full name, so a git.cmd on PATH is never read.
  const gitExe = (await findCli('git.exe', pathValue, deps))?.command ?? null
  for (const root of gitBashRoots({ gitExe, env: deps.env, pathValue })) {
    const accepted = await acceptGitRoot(root, deps.env, deps.isFile)
    if (accepted !== null) return accepted
  }
  return null
}

export async function requireGitBash(pathValue: string, deps: FindCliDeps): Promise<GitBash> {
  const found = await findGitBash(pathValue, deps)
  if (found === null) throw new Error(t('errors.gitBashMissing'))
  return found
}
