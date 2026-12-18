import { constants } from 'node:fs'
import { access, open, stat } from 'node:fs/promises'
import { posix, win32 } from 'node:path'
import { t } from '../../renderer/src/strings/t'
import type { Platform } from '../../shared/platform'
import { samePath } from '../../shared/path-rules'
import { executableNames, vendorFolders, type CliCommand } from './cli-command'
import { parseCmdShim } from './cmd-shim'

export interface FindCliDeps {
  platform: Platform
  /** Names normalised for the platform: PATHEXT and APPDATA are read upper-case. */
  env: NodeJS.ProcessEnv
  realHome: string
  /** Moly's own shims folder, never a CLI's real home. */
  skipFolder?: string
  isFile: (path: string) => Promise<boolean>
  readText: (path: string) => Promise<string>
}

const LAUNCHER_READ_LIMIT = 16 * 1024

/**
 * The CLI `bin` names, as an executable plus leading arguments; null when no folder holds it. The first
 * folder with a match decides, as it would for Windows itself. A `.cmd` or `.bat` is never run: it is read,
 * and replaced by what it would start when it is a known npm or pnpm launcher, else refused.
 */
export async function findCli(
  bin: string,
  pathValue: string,
  deps: FindCliDeps
): Promise<CliCommand | null> {
  const found = await firstFile(bin, pathValue, deps)
  if (found === null) return null
  if (deps.platform === 'mac' || win32.extname(found).toLowerCase() === '.exe')
    return { command: found, args: [] }
  const target = parseCmdShim(await deps.readText(found), found)
  if (target === null) throw new Error(t('errors.cliLauncherUnsupported', { bin, path: found }))
  const missing = (): Error => new Error(t('errors.cliLauncherTargetMissing', { bin, path: found }))
  if (target.kind === 'exe') {
    if (!(await deps.isFile(target.path))) throw missing()
    return { command: target.path, args: [] }
  }
  if (!(await deps.isFile(target.script))) throw missing()
  const node = (await deps.isFile(target.besideNode))
    ? target.besideNode
    : await firstFile('node.exe', pathValue, deps)
  if (node === null) throw new Error(t('errors.cliNeedsNode', { bin }))
  return { command: node, args: [target.script] }
}

/** Every folder findCli looks in, in its order, each once. */
export function cliSearchFolders(pathValue: string, deps: FindCliDeps): string[] {
  const path = deps.platform === 'windows' ? win32 : posix
  const { skipFolder } = deps
  const folders: string[] = []
  for (const folder of [
    ...pathValue.split(path.delimiter).filter((folder) => path.isAbsolute(folder)),
    ...vendorFolders(deps.env, deps.realHome, deps.platform)
  ]) {
    if (skipFolder !== undefined && samePath(folder, skipFolder, deps.platform)) continue
    if (!folders.some((seen) => samePath(seen, folder, deps.platform))) folders.push(folder)
  }
  return folders
}

async function firstFile(
  bin: string,
  pathValue: string,
  deps: FindCliDeps
): Promise<string | null> {
  const path = deps.platform === 'windows' ? win32 : posix
  const names = executableNames(bin, deps.platform, deps.env['PATHEXT'])
  for (const folder of cliSearchFolders(pathValue, deps)) {
    for (const name of names) {
      const candidate = path.join(folder, name)
      if (await deps.isFile(candidate)) return candidate
    }
  }
  return null
}

/** The disk behind FindCliDeps: an executable regular file, and the first 16 KiB of a launcher. */
export const diskFiles: Pick<FindCliDeps, 'isFile' | 'readText'> = {
  async isFile(path) {
    try {
      await access(path, constants.X_OK)
      return (await stat(path)).isFile()
    } catch {
      return false
    }
  },
  async readText(path) {
    const file = await open(path, 'r')
    try {
      const buffer = Buffer.alloc(LAUNCHER_READ_LIMIT)
      const { bytesRead } = await file.read(buffer, 0, LAUNCHER_READ_LIMIT, 0)
      return buffer.toString('utf8', 0, bytesRead)
    } finally {
      await file.close()
    }
  }
}
