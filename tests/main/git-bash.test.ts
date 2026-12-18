import { expect, it } from 'vitest'
import type { FindCliDeps } from '../../src/main/agents/find-cli'
import { acceptGitRoot, findGitBash, gitBashRoots, requireGitBash } from '../../src/main/git-bash'
import { t } from '../../src/renderer/src/strings/t'

const ENV = {
  PATHEXT: '.COM;.EXE;.BAT;.CMD',
  SYSTEMROOT: 'C:\\Windows',
  PROGRAMFILES: 'C:\\Program Files',
  'PROGRAMFILES(X86)': 'C:\\Program Files (x86)',
  PROGRAMW6432: 'C:\\Program Files',
  LOCALAPPDATA: 'C:\\Users\\a\\AppData\\Local'
}

/** The three files Moly checks a Git for Windows root by. */
const gitLayout = (root: string): string[] => [
  `${root}\\bin\\bash.exe`,
  `${root}\\usr\\bin\\bash.exe`,
  `${root}\\cmd\\git.exe`
]

function windows(files: string[]): FindCliDeps {
  const disk = new Set(files.map((path) => path.toLowerCase()))
  return {
    platform: 'windows',
    env: ENV,
    realHome: 'C:\\Users\\a',
    isFile: async (path) => disk.has(path.toLowerCase()),
    readText: async (path) => {
      throw new Error(`no launcher expected: ${path}`)
    }
  }
}

const found = (root: string): object => ({
  root,
  bash: `${root}\\bin\\bash.exe`,
  git: `${root}\\cmd\\git.exe`
})

it('finds the standard install from git.exe on PATH', async () => {
  const root = 'C:\\Program Files\\Git'
  expect(await findGitBash(`${root}\\cmd`, windows(gitLayout(root)))).toEqual(found(root))
})

it('finds a portable Git from its bin folder on PATH', async () => {
  const root = 'D:\\PortableGit'
  const deps = windows([...gitLayout(root), `${root}\\bin\\git.exe`])
  expect(await findGitBash(`${root}\\bin`, deps)).toEqual(found(root))
})

it('finds a Git in a custom folder known only from PATH', async () => {
  const root = 'E:\\dev\\git'
  expect(await findGitBash(`C:\\tools;${root}\\cmd`, windows(gitLayout(root)))).toEqual(found(root))
})

it('finds a Git whose git.exe is not on PATH from the parent of a bin entry', async () => {
  const root = 'E:\\dev\\git'
  expect(await findGitBash(`C:\\tools;${root}\\bin`, windows(gitLayout(root)))).toEqual(found(root))
})

it('refuses a root missing usr\\bin\\bash.exe and takes the next candidate', async () => {
  const broken = 'C:\\Program Files\\Git'
  const whole = 'C:\\Users\\a\\AppData\\Local\\Programs\\Git'
  const deps = windows([`${broken}\\bin\\bash.exe`, `${broken}\\cmd\\git.exe`, ...gitLayout(whole)])
  expect(await findGitBash('', deps)).toEqual(found(whole))
})

it("never takes WSL's bash.exe from System32", async () => {
  const deps = windows(['C:\\Windows\\System32\\bash.exe', ...gitLayout('C:\\Windows')])
  expect(await findGitBash('C:\\Windows\\System32;C:\\Windows\\bin', deps)).toBeNull()
  expect(await acceptGitRoot('C:\\WINDOWS', ENV, deps.isFile)).toBeNull()
})

it('is null when there is no Git for Windows, and requireGitBash says so', async () => {
  const deps = windows(['C:\\Windows\\System32\\bash.exe'])
  expect(await findGitBash('C:\\Windows\\System32', deps)).toBeNull()
  await expect(requireGitBash('C:\\Windows\\System32', deps)).rejects.toThrow(
    t('errors.gitBashMissing')
  )
})

it('lists roots from git.exe, the install folders, then PATH parents, each once', () => {
  expect(
    gitBashRoots({
      gitExe: 'C:\\Program Files\\Git\\mingw64\\bin\\git.exe',
      env: ENV,
      pathValue: 'c:\\program files\\git\\cmd;E:\\dev\\git\\bin;C:\\tools'
    })
  ).toEqual([
    'C:\\Program Files\\Git',
    'C:\\Program Files (x86)\\Git',
    'C:\\Users\\a\\AppData\\Local\\Programs\\Git',
    'E:\\dev\\git'
  ])
})
