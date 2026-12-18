import { lstat, stat, realpath, mkdir, rmdir } from 'node:fs/promises'
import { join } from 'node:path'
import { isDeviceNamespace, isGitSegment } from '../shared/path-rules'
import type { Platform } from '../shared/platform'
import { hasCode } from './errno'
import { createProjectRepo } from './git'
import { platform } from './platform'
import { t } from '../renderer/src/strings/t'

export function projectNameError(name: string, on: Platform = platform): string | null {
  if (
    !name ||
    name.trim() !== name ||
    /^[.]+$/.test(name) ||
    name.endsWith('.') ||
    /[<>:"/\\|?*\p{Cc}\p{Cf}]/u.test(name)
  )
    return t('project.invalidName')
  if (isGitSegment(name, on)) return t('project.reservedName')
  if (Buffer.byteLength(name) > 255) return t('project.nameTooLong')
  return null
}

export async function checkProjectFolder(
  parentPath: string,
  name: string,
  on: Platform = platform
): Promise<{ repoPath: string; error: string | null }> {
  if (isDeviceNamespace(parentPath, on))
    return { repoPath: '', error: t('project.unsupportedPath') }
  const error = projectNameError(name, on)
  if (error) return { repoPath: '', error }
  const wrap = (cause: unknown): never => {
    throw new Error(t('project.folderCheckFailed'), { cause })
  }
  const parent = await realpath(parentPath).catch(wrap)
  const info = await stat(parent).catch(wrap)
  if (!info.isDirectory()) throw new Error(t('project.folderCheckFailed'))
  const repoPath = join(parent, name)
  try {
    await lstat(repoPath)
    return { repoPath, error: t('project.folderExists') }
  } catch (error) {
    if (hasCode(error, 'ENOENT')) return { repoPath, error: null }
    return wrap(error)
  }
}

export async function createProjectFolder(
  parentPath: string,
  name: string,
  env: NodeJS.ProcessEnv
): Promise<string> {
  const { repoPath, error } = await checkProjectFolder(parentPath, name)
  if (error) throw new Error(error)
  try {
    await mkdir(repoPath)
  } catch (cause) {
    throw new Error(
      t(hasCode(cause, 'EEXIST') ? 'project.folderExists' : 'project.folderCreateFailed'),
      { cause }
    )
  }
  try {
    await createProjectRepo(repoPath, env)
  } catch (error) {
    try {
      await rmdir(repoPath)
    } catch (cause) {
      throw new AggregateError(
        [error, cause],
        error instanceof Error ? error.message : t('project.folderCreateFailed'),
        { cause }
      )
    }
    throw error
  }
  return repoPath
}
