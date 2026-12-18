import { createHash } from 'node:crypto'
import { lstat, readdir, readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { t } from '../../renderer/src/strings/t'
import { atPath, fileFailed, unlessCode } from '../errno'
import { CannotLink, linkShared, unlinkShared } from '../shared-link'
import { exitedWith, git } from '../git'
import { canLinkMain, detectedSetupCommand, NODE_MODULES, setupOf } from './dependency-setup'
import { commandWords } from './test-command'

export function unreadable(error: unknown): never {
  throw new Error(t('orchestrator.setup.detectFailed'), { cause: error })
}

async function filesOf(dir: string): Promise<string[]> {
  return readdir(dir).catch(unreadable)
}

export async function readSetupCommand(repoPath: string): Promise<string | null> {
  return detectedSetupCommand(await filesOf(repoPath))
}

const hashOf = (bytes: Buffer): string => createHash('sha256').update(bytes).digest('hex')

// Null when it is missing or not JSON: such a project is not linked, and its install says why.
export async function readPackageJson(cwd: string): Promise<unknown> {
  const text = await unlessCode('ENOENT', null, readFile(join(cwd, 'package.json'), 'utf8'))
  if (text === null) return null
  try {
    return JSON.parse(text) as unknown
  } catch {
    return null
  }
}

export interface WorktreeDependencies {
  command: string[] | null
  // '' when the project has no lockfile.
  lockfileHash: string
  // True when there is no folder to look for. A dead link counts as absent: stat follows it.
  folderPresent: boolean
  // The dependency folder's path in the worktree; null when the project has none.
  folder: string | null
  // The main folder's node_modules may stand in for an install (see canLinkMain). Never when the
  // author set their own command, which may do more than install, or when the task has a real
  // node_modules of its own.
  linkMain: boolean
  // The worktree's node_modules is a link that linkMain no longer allows.
  staleLink: boolean
}

async function mainAllowsLink(
  cwd: string,
  repoPath: string,
  files: readonly string[],
  lockfile: string,
  taskLock: string
): Promise<boolean> {
  const mainLock = await unlessCode('ENOENT', null, readFile(join(repoPath, lockfile)))
  const mainModules = await unlessCode('ENOENT', null, lstat(join(repoPath, NODE_MODULES)))
  return canLinkMain({
    files,
    packageJson: await readPackageJson(cwd),
    taskLock,
    mainLock: mainLock && hashOf(mainLock),
    // A link there may lead into another task's worktree, which can be removed at any time.
    mainModulesExists: mainModules?.isDirectory() ?? false
  })
}

// What a task's worktree says about its dependencies: the command that sets them up (the author's,
// else the one its lockfile names), the lockfile's hash, whether the dependency folder is there and
// whether the main folder's packages can be linked instead.
export async function readWorktreeDependencies(
  cwd: string,
  repoPath: string,
  custom: string | null
): Promise<WorktreeDependencies> {
  const files = await filesOf(cwd)
  const setup = setupOf(files)
  const command = commandWords(custom ?? detectedSetupCommand(files))
  if (!setup) {
    return {
      command,
      lockfileHash: '',
      folderPresent: true,
      folder: null,
      linkMain: false,
      staleLink: false
    }
  }
  const folder = join(cwd, setup.folder)
  const lockfileHash = hashOf(await readFile(join(cwd, setup.lockfile)).catch(unreadable))
  const own = await unlessCode('ENOENT', null, lstat(folder))
  const linked = own?.isSymbolicLink() === true
  const mayLink = custom === null && !own?.isDirectory()
  const linkMain =
    mayLink && (await mainAllowsLink(cwd, repoPath, files, setup.lockfile, lockfileHash))
  return {
    command,
    lockfileHash,
    folderPresent: (await unlessCode('ENOENT', null, stat(folder))) !== null,
    folder,
    linkMain,
    staleLink: linked && !linkMain
  }
}

// The command that replaces the worktree's node_modules with an install of its own, while that
// folder is a link; null otherwise.
export async function readLinkedInstall(
  cwd: string,
  custom: string | null
): Promise<string | null> {
  const entry = await unlessCode('ENOENT', null, lstat(join(cwd, NODE_MODULES)))
  return entry?.isSymbolicLink() ? (custom ?? detectedSetupCommand(await filesOf(cwd))) : null
}

// Removes the dependency folder when it is a link, so an install never writes through it into the
// folder it leads to.
export async function dropFolderLink(folder: string): Promise<void> {
  const entry = await unlessCode('ENOENT', null, lstat(folder))
  if (entry?.isSymbolicLink()) await atPath(folder, unlinkShared(folder))
}

// Every worktree Moly removes goes through here: git must never be the one to walk a junction into
// the main folder's packages, so the node_modules link goes first.
export async function removeWorktreeFolder(
  repoPath: string,
  worktree: string,
  force: readonly '--force'[],
  env: NodeJS.ProcessEnv
): Promise<void> {
  await dropFolderLink(join(worktree, NODE_MODULES))
  await git(repoPath, ['worktree', 'remove', ...force, worktree], env)
}

// Links the worktree's node_modules to the main folder's. A project that ignores only folders named
// node_modules (`node_modules/`) would see the link as a new file to commit, so the link is kept
// only when git ignores it. Returns whether it stands; a worktree Windows cannot link to the main folder
// gets an install of its own.
export async function linkMainModules(
  repoPath: string,
  cwd: string,
  env: NodeJS.ProcessEnv
): Promise<boolean> {
  const modules = join(cwd, NODE_MODULES)
  await dropFolderLink(modules)
  try {
    await linkShared(join(repoPath, NODE_MODULES), modules, 'folder')
  } catch (error) {
    if (error instanceof CannotLink) return false
    throw fileFailed(modules, error)
  }
  try {
    await git(cwd, ['check-ignore', '--quiet', NODE_MODULES], env)
    return true
  } catch (error) {
    await dropFolderLink(modules)
    if (exitedWith(error, 1)) return false
    throw error
  }
}
